import "../css/chat.css";

import morphdom from "morphdom";
import { Unpackr } from "msgpackr";
import { getDataUrlAspectRatio, getDataUrlDimensions } from "./binary.js";
import { parseDateTime } from "./date.js";
import { dropdown } from "./dropdown.js";
import { resetGenerationState, setGenerationState } from "./favicon.js";
import {
	clamp,
	confirmDialog,
	convertToJpeg,
	dataUrlFilename,
	dataUrlToBlobUrl,
	detectPlatform,
	download,
	fillSelect,
	formatBytes,
	formatMilliseconds,
	formatMoney,
	formatNumber,
	formatTimestamp,
	lines,
	make,
	notify,
	previewFile,
	previewImage,
	promptDialog,
	readFileAsDataUrl,
	resizeDataUrl,
	schedule,
	selectFile,
	uid,
	wrapJSON,
} from "./lib.js";
import { render, renderInline, stripMarkdown } from "./markdown.js";
import { classifyMediaURL } from "./media.js";
import { connectDB, load, onChange, refresh, store } from "./storage.js";
import "./youtube-play.js";
import youtubePlayScript from "./youtube-play.js?raw";

// Go sends counters as int64. BigInt values cannot be saved in the JSON reload checkpoint.
const streamDecoder = new Unpackr({
	useRecords: false,
	int64AsType: "number",
});

const ChunkType = {
	0: "start",
	1: "id",
	2: "reason",
	3: "reason_type",
	4: "text",
	5: "image",
	6: "tool",
	7: "error",
	8: "usage",
	9: "end",
	10: "alive",
	11: "audio",
	12: "retry",
	13: "cost_limit",
	14: "done",
};

const $version = document.getElementById("version"),
	$total = document.getElementById("total"),
	$chatTokens = document.getElementById("chat-tokens"),
	$costWarning = document.getElementById("cost-warning"),
	$costWarningText = document.getElementById("cost-warning-text"),
	$costWarningSettings = document.getElementById("cost-warning-settings"),
	$costLimit = document.getElementById("cost-limit"),
	$title = document.getElementById("title"),
	$titleRefresh = document.getElementById("title-refresh"),
	$titleText = document.getElementById("title-text"),
	$messages = document.getElementById("messages"),
	$chat = document.getElementById("chat"),
	$message = document.getElementById("message"),
	$top = document.getElementById("top"),
	$bottom = document.getElementById("bottom"),
	$resizeBar = document.getElementById("resize-bar"),
	$attachments = document.getElementById("attachments"),
	$role = document.getElementById("role").querySelector("select"),
	$model = document.getElementById("model"),
	$provider = document.getElementById("provider"),
	$proxy = document.getElementById("proxy").querySelector("select"),
	$providerSorting = document.getElementById("provider-sorting"),
	$modelBenchmark = document.getElementById("model-benchmark"),
	$imageResolution = document.getElementById("image-resolution"),
	$imageResize = document.getElementById("image-resize"),
	$maxImages = document.getElementById("max-images"),
	$imageAspect = document.getElementById("image-aspect"),
	$reasoningEffort = document.getElementById("reasoning-effort"),
	$prompt = document.getElementById("prompt"),
	$temperature = document.getElementById("temperature"),
	$iterations = document.getElementById("iterations"),
	$files = document.getElementById("files"),
	$json = document.getElementById("json"),
	$search = document.getElementById("search"),
	$bare = document.getElementById("bare"),
	$offline = document.getElementById("offline"),
	$compression = document.getElementById("compression"),
	$compressionWarning = document.getElementById("compression-warning"),
	$add = document.getElementById("add"),
	$send = document.getElementById("send"),
	$scrolling = document.getElementById("scrolling"),
	$upload = document.getElementById("upload"),
	$exportFormat = document.getElementById("export-format"),
	$exportRoles = document.getElementById("export-roles"),
	$export = document.getElementById("export-sidebar"),
	$import = document.getElementById("import-sidebar"),
	$clear = document.getElementById("clear"),
	$sidebar = document.getElementById("sidebar"),
	$sidebarTrigger = document.getElementById("sidebar-trigger"),
	$sidebarVersion = document.getElementById("sidebar-version"),
	$chatSettingsHeader = document.getElementById("chat-settings-header"),
	$chatSettingsBody = document.getElementById("chat-settings-body"),
	$chatSettingsCollapse = document.getElementById("chat-settings-collapse"),
	$uiTheme = document.getElementById("ui-theme"),
	$ttsModel = document.getElementById("tts-model"),
	$ttsVoice = document.getElementById("tts-voice"),
	$ttsPreview = document.getElementById("tts-preview"),
	$sEnabled = document.getElementById("s-enabled"),
	$modalSEnabled = document.getElementById("modal-s-enabled"),
	$openSettings = document.getElementById("open-settings"),
	$settingsClose = document.getElementById("settings-close"),
	$settingsModal = document.getElementById("settings-modal"),
	$settingsPersonalizationSection = document.getElementById("settings-personalization-section"),
	$sName = document.getElementById("s-name"),
	$sPrompt = document.getElementById("s-prompt"),
	$retryMaxRetries = document.getElementById("retry-max-retries"),
	$retryInitialDelay = document.getElementById("retry-initial-delay"),
	$retryMaxDelay = document.getElementById("retry-max-delay"),
	$timeOverride = document.getElementById("time-override"),
	$personalizationSection = document.getElementById("personalization-section"),
	$personalizationHeader = document.getElementById("personalization-header"),
	$personalizationCollapse = document.getElementById("personalization-collapse"),
	$personalizationBody = document.getElementById("personalization-body"),
	$saveCurrentChat = document.getElementById("save-current-chat"),
	$savedChatsList = document.getElementById("saved-chats-list"),
	$authentication = document.getElementById("authentication"),
	$authError = document.getElementById("auth-error"),
	$username = document.getElementById("username"),
	$password = document.getElementById("password"),
	$login = document.getElementById("login");

const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
	markdownImageRegex = /!\[([^\]]*)\]\((<[^>\n]+>|[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?[ \t]*\)/g,
	autoScrollResumeDistance = 50;

let platform = "";

detectPlatform().then(result => {
	platform = result;

	console.info(`Detected platform: ${platform}`);
});

const settings = {
	enabled: true,
	name: "",
	prompt: "",
};

const messages = [],
	models = {},
	audioModels = {},
	modelProviders = [],
	modelList = [],
	disabledModels = [],
	promptList = [],
	pendingImages = new Map(),
	pendingPreferences = new Map(),
	preferenceRevisions = new Map();

let autoScrolling = false,
	autoScrollingPaused = false,
	awaitingScroll = false,
	allowFiles = true,
	jsonMode = false,
	searchTool = false,
	bareMode = false,
	offlineMode = false,
	compressionMode = false,
	exportFormat = "whiskr",
	exportRoles = ["user", "assistant"],
	chatTitle = false,
	chatTitleEnabled = false,
	chatFilename = false,
	sessionID = false,
	timeOverride = false,
	modelBenchmarkMode = "intelligence";

let searchAvailable = false,
	ttsAvailable = false,
	isResizing = false,
	isManualScrolling = false,
	isUploading = false,
	usageType = "monthly",
	totalUsage = {},
	promptOverheads = {};

let scrollButtonRaf,
	autoScrollResumeTimeout,
	autoScrollResumePending = false,
	lastTouchY = null,
	lastMessagesScrollTop = 0;

let modelDropdown,
	reasoningDropdown,
	providerDropdown,
	exportRolesDropdown,
	chatTokensRequest = 0,
	modelProvidersRequest = 0;

let costLimit = 2,
	nextInputCost = null,
	costPause = null,
	generationConfirmationPending = false;

const benchmarkLabels = {
	intelligence: "Intelligence",
	coding: "Coding",
	agentic: "Agentic",
};

const benchmarkFormatter = new Intl.NumberFormat("en-US", {
	maximumFractionDigits: 1,
});

const preferenceControls = {
	cost_limit: { key: "cost-limit", control: $costLimit, fallback: 2 },
	retry_max_retries: { key: "retry-settings", field: "max_retries", control: $retryMaxRetries, fallback: 5 },
	retry_initial_delay: { key: "retry-settings", field: "initial_delay", control: $retryInitialDelay, fallback: 2 },
	retry_max_delay: { key: "retry-settings", field: "max_delay", control: $retryMaxDelay, fallback: 30 },
	tts_model: { key: "tts-model", control: $ttsModel, fallback: "" },
	tts_voice: { key: "tts-voice", control: $ttsVoice, fallback: "" },
	theme: { key: "ui-theme", control: $uiTheme, fallback: "catppuccin" },
	provider_sorting: { key: "provider", control: $providerSorting, fallback: "" },
	model_benchmark: { key: "model-benchmark", control: $modelBenchmark, fallback: "intelligence" },
	image_resize: { key: "image-resize", control: $imageResize, fallback: "8192" },
	max_images: { key: "max-images", control: $maxImages, fallback: 8 },
};

let preferencesReady = false,
	preferenceSave = null;

function normalizeModelBenchmark(mode) {
	if (mode === "intelligence" || mode === "coding" || mode === "agentic") {
		return mode;
	}

	return "none";
}

function getBenchmarkRanks(mode) {
	if (mode === "none") {
		return {};
	}

	const ranked = modelList
		.filter(model => Number.isFinite(model?.benchmarks?.[mode]))
		.sort((a, b) => {
			const aValue = a.benchmarks[mode],
				bValue = b.benchmarks[mode];

			if (aValue === bValue) {
				return a.name.localeCompare(b.name);
			}

			return bValue - aValue;
		});

	const ranks = {};

	for (const [index, model] of ranked.entries()) {
		ranks[model.id] = index + 1;
	}

	return ranks;
}

function getBenchmarkSubtitle(model, mode = modelBenchmarkMode, ranks = false) {
	if (mode === "none") {
		return "";
	}

	const value = model?.benchmarks?.[mode];

	if (!Number.isFinite(value)) {
		return "";
	}

	const rank = ranks?.[model.id];

	if (Number.isInteger(rank) && rank > 0) {
		return `${benchmarkLabels[mode]}: ${benchmarkFormatter.format(value)} (#${rank})`;
	}

	return `${benchmarkLabels[mode]}: ${benchmarkFormatter.format(value)}`;
}

function updateModelBenchmarkDisplay(mode = modelBenchmarkMode) {
	modelBenchmarkMode = normalizeModelBenchmark(mode);

	if ($modelBenchmark.value !== modelBenchmarkMode) {
		$modelBenchmark.value = modelBenchmarkMode;
	}

	const ranks = getBenchmarkRanks(modelBenchmarkMode),
		subtitles = {};

	for (const model of modelList) {
		subtitles[model.id] = getBenchmarkSubtitle(model, modelBenchmarkMode, ranks);
	}

	for (const option of $model.options) {
		const subtitle = subtitles[option.value] || "";

		if (subtitle) {
			option.dataset.subtitle = subtitle;
		} else {
			delete option.dataset.subtitle;
		}
	}

	modelDropdown?.setSubtitles(subtitles);
}

function updateTotalUsage() {
	$total.textContent = `${usageType[0].toUpperCase()} / ${formatMoney(totalUsage[usageType] || 0)}`;

	const titles = {
		total: "Whiskr: All-time usage",
		monthly: "Whiskr: Usage this month",
		weekly: "Whiskr: Usage this week",
		daily: "Whiskr: Usage today",
	};

	$total.title = titles[usageType] || "Usage";
}

function estimateImageTokens(width, height) {
	if (width < 512 && height < 512) {
		return 85;
	}

	const maxSize = parseInt($imageResize.value, 10);

	if (maxSize > 0 && (width > maxSize || height > maxSize)) {
		const scale = maxSize / Math.max(width, height);

		width = Math.floor(width * scale);
		height = Math.floor(height * scale);
	}

	const estimatedTokens = Math.ceil((width * height) / 850);

	return Math.min(estimatedTokens, 2500);
}

function estimateDataUrlTokens(dataUrl) {
	const dims = getDataUrlDimensions(dataUrl);

	if (dims) {
		return estimateImageTokens(dims.width, dims.height);
	}

	return 85;
}

function lastUserIndex() {
	if (($message.value.trim() || attachments.length) && $role.value === "user") {
		return messages.length;
	}

	for (let i = messages.length - 1; i >= 0; i--) {
		if (messages[i].isUser()) {
			return i;
		}
	}

	return -1;
}

function updateCompressionWarning(extraTokens) {
	$compressionWarning.hidden = compressionMode || extraTokens <= 0;

	if (!$compressionWarning.hidden) {
		$compressionWarning.textContent = `+${formatNumber(extraTokens)} tkn - compression off`;
	}
}

function updateCostWarning() {
	if (costPause && (costPause.message !== messages.at(-1) || costPause.model !== models[$model.value]?.slug || costPause.provider !== $provider.value)) {
		costPause = null;
	}

	const cost = costPause?.cost ?? nextInputCost,
		limit = costPause?.limit ?? costLimit;

	$costWarning.hidden = !Number.isFinite(cost) || cost < limit;

	if ($costWarning.hidden) {
		$costWarningText.textContent = "";

		return;
	}

	const prefix = costPause ? "Paused" : "Next message",
		action = costPause ? "Generate again to review and confirm the next iteration." : "Generate to review and confirm.";

	$costWarningText.textContent = `${prefix}: ~${formatMoney(cost)} input before cache discounts (limit ${formatMoney(limit)}). ${action}`;
}

function restoreCostLimit(limit = load("cost-limit", 2)) {
	const nextLimit = Number.isFinite(limit) && limit > 0 ? limit : 2;

	if (nextLimit !== costLimit) {
		costPause = null;
	}

	costLimit = nextLimit;

	$costLimit.value = costLimit;
	$costLimit.classList.remove("invalid");
	$costLimit.setAttribute("aria-invalid", "false");

	updateCostWarning();
}

function resetCostPause() {
	costPause = null;

	schedule(updateChatTokens);
}

function effectivePricing(pricing, inputTokens) {
	let effective = pricing;

	for (const override of pricing?.overrides || []) {
		if (inputTokens < override.min_input_tokens) {
			continue;
		}

		if (effective === pricing) {
			effective = { ...pricing };
		}

		Object.assign(effective, override);
	}

	return effective;
}

function pricingOverrideDetails(pricing) {
	const lines = [];

	for (const override of pricing?.overrides || []) {
		const effective = effectivePricing(pricing, override.min_input_tokens);

		lines.push(`>= ${formatNumber(override.min_input_tokens)} input tokens: ${formatMoney(effective.input)} In | ${formatMoney(effective.output)} Out`);
	}

	return lines;
}

async function updateChatTokens() {
	if (!$chatTokens) {
		return;
	}

	const request = ++chatTokensRequest,
		lastUser = lastUserIndex();

	let total = 0,
		extraTokens = 0;

	if (compressionMode) {
		updateCompressionWarning(0);
	}

	for (let i = 0; i < messages.length; i++) {
		const msg = messages[i],
			canCompress = msg.hasTool() && i < lastUser,
			compressed = compressionMode && canCompress;

		msg.markCompressed(compressed);

		let tokens = msg.getTokens() || 0;

		if (canCompress) {
			const compressedTokens = (await msg.getCompressedTokens()) || 0;

			if (request !== chatTokensRequest) {
				return;
			}

			extraTokens += tokens - compressedTokens;

			if (compressed) {
				tokens = compressedTokens;
			}
		}

		total += tokens;
	}

	updateCompressionWarning(extraTokens);

	const pendingText = $message.value.trim();

	if (pendingText.length > 0) {
		total += (await resolveTokenCount(pendingText)) || 0;

		if (request !== chatTokensRequest) {
			return;
		}
	}

	for (const file of attachments) {
		if (file.tokens) {
			total += file.tokens;
		}
	}

	const imageRegex = /!\[.*?\]\(([a-f0-9]{8})\.[^)]+\)/g;

	let match;

	const usedImages = new Set();

	while ((match = imageRegex.exec(pendingText)) !== null) {
		usedImages.add(match[1]);
	}

	for (const hash of usedImages) {
		const dataUrl = pendingImages.get(hash);

		if (dataUrl) {
			total += estimateDataUrlTokens(dataUrl);
		} else {
			total += 85;
		}
	}

	if (pendingText.length > 0 || attachments.length > 0 || usedImages.size > 0) {
		total += 5;
	}

	const selectedPrompt = promptList.find(p => p.key === $prompt.value);

	if (selectedPrompt?.tokens) {
		total += selectedPrompt.tokens;
	}

	if (selectedPrompt?.key && !bareMode && settings.enabled) {
		total += (await resolveTokenCount(`${$sName.value}\n${$sPrompt.value}`)) || 0;

		if (request !== chatTokensRequest) {
			return;
		}
	}

	if (!bareMode) {
		if (allowFiles) {
			total += promptOverheads?.files || 45;
		} else if (attachments.length > 0 || pendingText.length > 0 || messages.some(msg => (msg.isUser() && msg.getData().files?.length > 0) || msg.getData().text?.length > 0)) {
			total += promptOverheads?.no_files || 40;
		}

		if (searchTool) {
			total += promptOverheads?.search || 300;
		}
	}

	if (jsonMode) {
		total += 10;
	}
	if (messages.length > 0 || pendingText.length > 0 || attachments.length > 0 || usedImages.size > 0) {
		total += 5;
	}

	const modelData = models[$model.value],
		selectedProvider = modelProviders.find(provider => provider.slug === $provider.value),
		pricing = effectivePricing(modelData ? selectedProvider || modelData.pricing : null, total);

	nextInputCost = Number.isFinite(pricing?.input) ? total * pricing.input / 1000000 : null;

	updateCostWarning();

	let costStr = "?";

	if (pricing?.input !== undefined) {
		let estimatedCachedTokens = 0;

		for (let i = messages.length - 1; i >= 0; i--) {
			if (messages[i].isAssistant()) {
				estimatedCachedTokens = messages[i].getReusableCachedTokens(modelData, selectedProvider);

				break;
			}
		}

		estimatedCachedTokens = Math.min(total, estimatedCachedTokens);

		const cacheReadPrice = pricing.cache_read ?? pricing.input,
			uncachedTokens = total - estimatedCachedTokens,
			costEstimate = (uncachedTokens * pricing.input + estimatedCachedTokens * cacheReadPrice) / 1000000;

		costStr = formatMoney(costEstimate);
	}

	let chatCost = 0,
		chatCachedTokens = 0;

	for (const msg of messages) {
		chatCost += msg.getCost() || 0;
		chatCachedTokens += msg.getCachedTokens();
	}

	const chatCostStr = chatCost > 0 ? `&nbsp;&nbsp;|&nbsp;&nbsp;<span title="Actual total cost of the entire chat">${formatMoney(chatCost)}</span>` : "",
		chatCachedStr = chatCachedTokens > 0 ? `&nbsp;&nbsp;|&nbsp;&nbsp;<span title="Cache-read tokens across the entire chat">${formatNumber(chatCachedTokens)}t cached</span>` : "";

	$chatTokens.innerHTML = `<span title="Estimated cost of next message">~${formatNumber(total)}t (~${costStr})</span>${chatCostStr}${chatCachedStr}`;
}

function updateTitle() {
	if (!chatTitleEnabled) {
		return;
	}

	const title = chatTitle || "New Chat";

	$title.classList.toggle("hidden", !messages.length);

	$titleText.textContent = title;

	document.title = `whiskr${chatTitle ? ` - ${chatTitle}` : ""}`;

	store("title", chatTitle);
	store("file", chatFilename);
}

function updatePersonalizationVisualState() {
	const isDisabled = !settings.enabled;

	$personalizationSection?.classList.toggle("disabled", isDisabled);
	$settingsPersonalizationSection?.classList.toggle("disabled", isDisabled);

	$sName.disabled = isDisabled;
	$sPrompt.disabled = isDisabled;
}

function readRetrySettings() {
	const retry = {
		max_retries: $retryMaxRetries.valueAsNumber,
		initial_delay: $retryInitialDelay.valueAsNumber,
		max_delay: $retryMaxDelay.valueAsNumber,
	};

	const validRetries = Number.isInteger(retry.max_retries) && retry.max_retries >= 0 && retry.max_retries <= 100,
		validInitialDelay = Number.isInteger(retry.initial_delay) && retry.initial_delay >= 1 && retry.initial_delay <= 3600,
		validMaxDelay = Number.isInteger(retry.max_delay) && retry.max_delay >= retry.initial_delay && retry.max_delay <= 3600;

	$retryMaxRetries.classList.toggle("invalid", !validRetries);
	$retryInitialDelay.classList.toggle("invalid", !validInitialDelay);
	$retryMaxDelay.classList.toggle("invalid", !validMaxDelay);

	$retryMaxRetries.setAttribute("aria-invalid", !validRetries);
	$retryInitialDelay.setAttribute("aria-invalid", !validInitialDelay);
	$retryMaxDelay.setAttribute("aria-invalid", !validMaxDelay);

	return validRetries && validInitialDelay && validMaxDelay ? retry : null;
}

function restoreRetrySettings(retry = load("retry-settings")) {
	$retryMaxRetries.value = retry?.max_retries ?? 5;
	$retryInitialDelay.value = retry?.initial_delay ?? 2;
	$retryMaxDelay.value = retry?.max_delay ?? 30;

	if (!readRetrySettings()) {
		$retryMaxRetries.value = 5;
		$retryInitialDelay.value = 2;
		$retryMaxDelay.value = 30;

		readRetrySettings();
	}
}

async function syncSavedChats() {
	await refresh(["saved-chats"]);

	renderSavedChats();
}

let syncReady = false;

function setupCrossTabSync() {
	if (syncReady) {
		return;
	}

	syncReady = true;

	onChange(change => {
		if (!change || change.isLocal || !change.key) {
			return;
		}

		if (change.key === "saved-chats") {
			schedule(syncSavedChats);
		}

		if (change.key === "retry-settings") {
			restoreRetrySettings(change.value);
		}

		if (change.key === "cost-limit" && !pendingPreferences.has("cost_limit")) {
			restoreCostLimit(change.value);
		}

		if (change.key === "model-favorites" && modelDropdown) {
			schedule(() => {
				modelDropdown.setFavorites(change.value || []);
			});
		}
	});
}

function distanceFromBottom() {
	return $messages.scrollHeight - ($messages.scrollTop + $messages.clientHeight);
}

function updateScrollButton() {
	if (scrollButtonRaf) {
		return;
	}

	scrollButtonRaf = requestAnimationFrame(() => {
		scrollButtonRaf = null;

		const bottom = distanceFromBottom();

		$top.classList.toggle("hidden", $messages.scrollTop < 80);
		$bottom.classList.toggle("hidden", bottom <= autoScrollResumeDistance && !autoScrollingPaused);
	});
}

function cancelAutoScrollResume() {
	clearTimeout(autoScrollResumeTimeout);

	autoScrollResumeTimeout = null;
	autoScrollResumePending = false;
}

function queueAutoScrollResume() {
	clearTimeout(autoScrollResumeTimeout);

	autoScrollResumePending = true;
	autoScrollResumeTimeout = null;

	if (isManualScrolling) {
		return;
	}

	autoScrollResumeTimeout = setTimeout(() => {
		autoScrollResumeTimeout = null;

		if (!autoScrollResumePending || isManualScrolling) {
			return;
		}

		autoScrollResumePending = false;

		resumeAutoScrolling();
		scroll();
	}, 150);
}

function finishManualScrolling() {
	if (!isManualScrolling) {
		return;
	}

	isManualScrolling = false;

	if (autoScrollResumePending) {
		queueAutoScrollResume();
	}
}

function setAutoScrolling(enabled) {
	const changed = autoScrolling !== enabled;

	cancelAutoScrollResume();

	autoScrolling = enabled;
	autoScrollingPaused = false;

	$scrolling.title = `${enabled ? "Turn off" : "Turn on"} auto-scrolling`;
	$scrolling.classList.toggle("on", enabled);
	$scrolling.classList.remove("paused");

	if (changed) {
		store("scrolling", enabled);
	}

	if (enabled) {
		scroll();
	}
}

function suspendAutoScrolling() {
	cancelAutoScrollResume();

	if (!autoScrolling || autoScrollingPaused) {
		return;
	}

	autoScrollingPaused = true;

	$scrolling.title = "Auto-scrolling paused; scroll to bottom to resume";
	$scrolling.classList.add("paused");
}

function resumeAutoScrolling() {
	cancelAutoScrollResume();

	if (!autoScrollingPaused) {
		return;
	}

	autoScrollingPaused = false;

	$scrolling.title = `${autoScrolling ? "Turn off" : "Turn on"} auto-scrolling`;
	$scrolling.classList.remove("paused");
}

function scroll() {
	if (awaitingScroll || !autoScrolling || autoScrollingPaused) {
		updateScrollButton();

		return;
	}

	awaitingScroll = true;

	requestAnimationFrame(() => {
		if (autoScrolling && !autoScrollingPaused) {
			$messages.scrollTop = $messages.scrollHeight;
		}

		awaitingScroll = false;

		updateScrollButton();
	});
}

function goToBottom() {
	resumeAutoScrolling();

	if (autoScrolling && $chat.classList.contains("completing")) {
		scroll();

		return;
	}

	$messages.scroll({
		top: $messages.scrollHeight,
		behavior: "smooth",
	});
}

function applyTheme(theme) {
	document.body.classList.remove(
		"rose-pine",
		"gruvbox",
		"tokyo-night",
		"nord",
		"dracula",
		"one-dark",
		"everforest",
		"night-owl",
		"aura",
		"kanagawa",
		"poimandres",
		"andromeda",
		"vitesse",
		"synthwave-84"
	);

	if (theme && theme !== "catppuccin") {
		document.body.classList.add(theme);
	}

	syncDesktopTitlebar();
}

function syncDesktopTitlebar() {
	if (typeof setTitlebarTheme !== "function") {
		return;
	}

	const css = getComputedStyle(document.body);

	setTitlebarTheme(
		css.getPropertyValue("--c-mantle").trim(),
		css.getPropertyValue("--c-text").trim()
	);
}

function mark(index) {
	for (let x = 0; x < messages.length; x++) {
		messages[x].mark(Number.isInteger(index) && x >= index);
	}
}

async function insertImageIntoTextarea(dataUrl, textarea) {
	const filename = await dataUrlFilename(dataUrl),
		hash = filename.replace(/\.[^/.]+$/, "");

	if (textarea === $message) {
		pendingImages.set(hash, dataUrl);
	} else {
		const msg = messages.find(_msg => _msg.getEditTextarea() === textarea);

		if (msg) {
			msg.addInlineImage(hash, dataUrl);
		}
	}

	const placeholder = `![img](${filename})`,
		start = textarea.selectionStart,
		end = textarea.selectionEnd,
		text = textarea.value;

	textarea.value = text.slice(0, start) + placeholder + text.slice(end);

	textarea.selectionStart = textarea.selectionEnd = start + placeholder.length;

	if (textarea === $message) {
		store("message", textarea.value);
	}
}

class Message {
	#id;
	#role;
	#reasoning;
	#reasoningType;
	#text;
	#images = [];
	#imageBlobs = new Map();
	#files = [];
	#inlineImages = new Map();
	#inlineImagesBlobs = new Map();

	#audioBlob = null;
	#audioUrl = null;
	#audioElement = null;
	#audioState = "idle";

	#tool;
	#tags = [];
	#iteration = "";
	#time = 0;
	#ttfr = 0;
	#ttft = 0;
	#statistics;
	#error = false;

	#editing = false;
	#state = false;
	#loading = false;
	#inline = {};

	#saveTimeout;
	#renderTimeout;
	#renderQueued = new Set();

	#_diff;
	#pending = {};
	#patching = {};

	#_message;
	#_tags;
	#_iteration;
	#_time;
	#_retryLabel;
	#_files;
	#_reasoning;
	#_text;
	#_error;
	#_edit;
	#_images;
	#_tool;
	#_statistics;
	#_roleSelect;
	#_optSpeak;
	#_optSpeakRefresh;
	#_optSpeakDownload;
	#tokens = 0;
	#textTokens = 0;
	#toolTokens = 0;
	#compressedToolTokensPromise;
	#reasoningTokens = 0;

	constructor(data) {
		this.#id = uid();
		this.#role = data.role;
		this.#reasoning = data.reasoning || "";
		this.#reasoningType = data.reasoningType || "";
		this.#text = data.text || "";

		this.#iteration = data.iteration;
		this.#time = data.time;
		this.#ttfr = data.ttfr;
		this.#ttft = data.ttft;

		if (data.inlineImages) {
			if (data.inlineImages instanceof Map) {
				this.#inlineImages = new Map(data.inlineImages);
			} else if (Array.isArray(data.inlineImages)) {
				this.#inlineImages = new Map(data.inlineImages);
			}
		}

		this.#_diff = document.createElement("div");

		this.#build(data.collapsed);
		this.#render();

		if (data.tool?.name) {
			this.setTool(data.tool);
		}

		if (data.files) {
			for (const file of data.files) {
				this.addFile(file);
			}
		}

		if (data.images) {
			for (const image of data.images) {
				this.addImage(image);
			}
		}

		if (data.tags) {
			for (const tag of data.tags) {
				this.addTag(tag);
			}
		}

		if (data.statistics) {
			this.setStatistics(data.statistics);
		}

		if (data.error) {
			this.setError(data.error);
		}

		if (data.tokens) {
			this.#tokens = data.tokens;

			if (data.textTokens === undefined) {
				this.#textTokens = data.tokens - this.getImageTokens();
			} else {
				this.#textTokens = data.textTokens;
			}

			if (data.toolTokens !== undefined) {
				this.#toolTokens = data.toolTokens;
			}

			if (data.reasoningTokens !== undefined) {
				this.#reasoningTokens = data.reasoningTokens;
			}

			messages.push(this);

			updateChatTokens();
		} else {
			messages.push(this);

			this.calculateTokens();
		}

		this.save();
	}

	#build(collapsed) {
		// main message div
		this.#_message = make("div", "message", this.#role, collapsed ? "collapsed" : "");

		// header
		const _header = make("div", "header");

		this.#_message.appendChild(_header);

		_header.addEventListener("auxclick", event => {
			if (event.button !== 1) {
				return;
			}

			this.#_message.scrollIntoView({
				behavior: "smooth",
				block: "start",
			});

			updateScrollButton();

			suspendAutoScrolling();
		});

		// message role (wrapper)
		const _wrapper = make("div", "role", this.#role);

		_header.appendChild(_wrapper);

		// message role selector
		this.#_roleSelect = make("select");

		fillSelect(
			this.#_roleSelect,
			[
				{ value: "user", label: "user", selected: this.#role === "user" },
				{ value: "assistant", label: "assistant", selected: this.#role === "assistant" },
				{ value: "system", label: "system", selected: this.#role === "system" },
			],
			(el, option) => {
				el.value = option.value;
				el.textContent = option.label;

				if (option.selected) {
					el.selected = true;
				}
			}
		);

		_wrapper.appendChild(this.#_roleSelect);

		dropdown(this.#_roleSelect);

		this.#_roleSelect.addEventListener("change", () => {
			const newRole = this.#_roleSelect.value;

			if (this.#role === newRole) {
				return;
			}

			this.setRole(newRole);
		});

		// message tags
		this.#_tags = make("div", "tags");

		_wrapper.appendChild(this.#_tags);

		// message options
		const _opts = make("div", "options");

		_header.appendChild(_opts);

		// collapse option
		const _optCollapse = make("button", "collapse");

		_optCollapse.title = "Collapse/Expand message";

		_opts.appendChild(_optCollapse);

		_optCollapse.addEventListener("click", () => {
			this.#_message.classList.toggle("collapsed");

			updateScrollButton();

			scroll();

			this.save();
		});

		// file options
		const _fileControls = make("div", "file-controls");

		_opts.appendChild(_fileControls);

		// attach option
		let _attach = false;

		if (this.#role === "user") {
			_attach = make("button", "attach");

			_attach.title = "Add files to this message";

			_fileControls.appendChild(_attach);

			_attach.addEventListener("click", () => {
				uploadToMessage(_attach, this);
			});
		}

		// clear files option
		const _optClearFiles = make("button", "clear-files");

		_optClearFiles.title = "Remove all files from this message";

		_fileControls.appendChild(_optClearFiles);

		_optClearFiles.addEventListener("click", () => {
			this.clearFiles();
		});

		// copy option
		const _optCopy = make("button", "copy");

		_optCopy.title = "Copy message content";

		_opts.appendChild(_optCopy);

		// dev stats option
		const _optDevStats = make("button", "dev-stats");

		_optDevStats.title = "Copy exact stats";

		_opts.appendChild(_optDevStats);

		let timeout;

		_optCopy.addEventListener("click", () => {
			this.stopEdit();

			clearTimeout(timeout);

			navigator.clipboard.writeText(this.#text);

			_optCopy.classList.add("copied");

			timeout = setTimeout(() => {
				_optCopy.classList.remove("copied");
			}, 1000);
		});

		_optDevStats.addEventListener("click", () => {
			this.stopEdit();

			clearTimeout(timeout);

			navigator.clipboard.writeText(this.#buildStatsText());

			_optDevStats.classList.add("copied");

			timeout = setTimeout(() => {
				_optDevStats.classList.remove("copied");
			}, 1000);
		});

		// retry option
		const _assistant = this.#role === "assistant",
			_retryLabel = _assistant ? "Delete message and messages after this one and try again" : "Delete messages after this one and try again";

		const _optRetry = make("button", "retry");

		_optRetry.title = _retryLabel;

		_opts.appendChild(_optRetry);

		_optRetry.addEventListener("mouseenter", () => {
			const index = this.index(_assistant ? 0 : 1);

			mark(index);
		});

		_optRetry.addEventListener("mouseleave", () => {
			mark(false);
		});

		_optRetry.addEventListener("click", () => {
			const index = this.index(_assistant ? 0 : 1);

			if (index === false) {
				return;
			}

			abortNow();

			this.stopEdit();

			for (let i = 0; i < index; i++) {
				messages[i].stopEdit();
			}

			while (messages.length > index) {
				messages[messages.length - 1].delete();
			}

			mark(false);

			generate(false, true);
		});

		// edit option
		const _optEdit = make("button", "edit");

		_optEdit.title = "Edit message content";

		_opts.appendChild(_optEdit);

		_optEdit.addEventListener("click", () => {
			if (this.#_message.classList.contains("collapsed")) {
				_optCollapse.click();
			}

			this.toggleEdit();
		});

		// delete option
		const _optDelete = make("button", "delete");

		_optDelete.title = "Delete message";

		_opts.appendChild(_optDelete);

		_optDelete.addEventListener("click", () => {
			this.delete();
		});

		// message body
		const _body = make("div", "body");

		this.#_message.appendChild(_body);

		// info section
		const _info = make("div", "info");

		_body.appendChild(_info);

		// iteration
		this.#_iteration = make("div", "iteration");

		this.#_iteration.title = "Iteration";
		this.#_iteration.textContent = this.#iteration || "";

		_info.appendChild(this.#_iteration);

		// time
		this.#_time = make("div", "time");

		_info.appendChild(this.#_time);

		// loader
		const _loader = make("div", "loader");

		_loader.append(make("span"), make("span"), make("span"));

		const _preparing = make("div", "preparing-label");

		_preparing.textContent = "Preparing…";
		_preparing.setAttribute("role", "status");

		_loader.appendChild(_preparing);

		this.#_retryLabel = make("div", "retry-label");

		this.#_retryLabel.hidden = true;
		this.#_retryLabel.setAttribute("role", "status");

		_loader.appendChild(this.#_retryLabel);

		_body.appendChild(_loader);

		// message files
		this.#_files = make("div", "files", "reorderable");

		_body.appendChild(this.#_files);

		this.#setupFileReorder();

		// message reasoning (wrapper)
		const _reasoning = make("div", "reasoning");

		_body.appendChild(_reasoning);

		// message reasoning (toggle)
		const _toggle = make("button", "toggle");

		_toggle.textContent = "Reasoning";

		_reasoning.appendChild(_toggle);

		_toggle.addEventListener("click", () => {
			this.#updateReasoningHeight();

			_reasoning.classList.toggle("expanded");

			scroll();

			updateScrollButton();
		});

		// message reasoning (content)
		this.#_reasoning = make("div", "reasoning-text", "markdown");

		_reasoning.appendChild(this.#_reasoning);

		// message content
		this.#_text = make("div", "text", "markdown");

		_body.appendChild(this.#_text);

		this.#_text.addEventListener("click", event => {
			if (event.ctrlKey && !event.target.closest(".no-click") && !this.#state) {
				event.preventDefault();

				if (!this.#editing) {
					if (this.#_message.classList.contains("collapsed")) {
						this.#_message.classList.remove("collapsed");

						updateScrollButton();

						scroll();
					}

					this.toggleEdit();
				}

				return;
			}

			this.#handlePreview(event);
		});

		this.#_text.addEventListener("auxclick", event => {
			if (event.button !== 1) {
				return;
			}

			this.#handlePreview(event);
		});

		// message edit textarea
		this.#_edit = make("textarea", "text");

		_body.appendChild(this.#_edit);

		this.#_edit.addEventListener("keydown", event => {
			if (event.ctrlKey && event.key === "Enter") {
				this.toggleEdit();
			} else if (event.key === "Escape") {
				this.#_edit.value = this.#text;

				this.toggleEdit();
			}
		});

		this.#_edit.addEventListener("input", () => {
			this.updateEditHeight();
		});

		// paste in edit textarea
		this.#_edit.addEventListener("paste", async event => {
			const items = event.clipboardData?.items;

			if (!items) {
				return;
			}

			for (const item of items) {
				if (item.type.startsWith("image/")) {
					event.preventDefault();

					const file = item.getAsFile(),
						dataUrl = await readFileAsDataUrl(file);

					await insertImageIntoTextarea(dataUrl, this.#_edit);
				}
			}
		});

		// message images
		this.#_images = make("div", "images");

		_body.appendChild(this.#_images);

		// message tool
		this.#_tool = make("div", "tool");

		_body.appendChild(this.#_tool);

		// tool call
		const _call = make("div", "call");

		this.#_tool.appendChild(_call);

		_call.addEventListener("click", () => {
			this.#updateToolHeight();
			this.#_tool.classList.toggle("expanded");

			scroll();

			updateScrollButton();
		});

		// tool call name
		const _callName = make("div", "name");

		_call.appendChild(_callName);

		// tool call arguments
		const _callArguments = make("div", "arguments");

		_call.appendChild(_callArguments);

		// tool call cost
		const _callCost = make("div", "cost");

		_callCost.title = "Cost of this tool call";

		this.#_tool.appendChild(_callCost);

		// tool call result
		const _callResult = make("div", "result", "markdown");

		this.#_tool.appendChild(_callResult);

		// statistics
		this.#_statistics = make("div", "statistics");

		this.#_message.appendChild(this.#_statistics);

		// voice controls (if tts is available)
		if (ttsAvailable) {
			this.#_message.classList.add("has-voice");

			const _voiceControls = make("div", "voice-controls");

			this.#_optSpeak = make("button", "speak");

			this.#_optSpeak.title = "Read message out loud";

			_voiceControls.appendChild(this.#_optSpeak);

			this.#_optSpeakRefresh = make("button", "speak-refresh");

			this.#_optSpeakRefresh.title = "Regenerate voice from scratch";
			this.#_optSpeakRefresh.style.display = "none";

			_voiceControls.appendChild(this.#_optSpeakRefresh);

			this.#_optSpeakDownload = make("button", "speak-download");

			this.#_optSpeakDownload.title = "Download voice as audio file";
			this.#_optSpeakDownload.style.display = "none";

			_voiceControls.appendChild(this.#_optSpeakDownload);

			this.#_optSpeak.addEventListener("click", () => {
				this.toggleSpeak();
			});

			this.#_optSpeakRefresh.addEventListener("click", () => {
				this.triggerSpeak(true);
			});

			this.#_optSpeakDownload.addEventListener("click", () => {
				this.downloadSpeak();
			});

			this.#_message.appendChild(_voiceControls);
		}

		// add to dom
		$messages.appendChild(this.#_message);

		scroll();
	}

	#handlePreview(event) {
		const inline = event.target.closest(".inline-file[data-id],.inline-svg[data-id]"),
			id = inline?.dataset?.id;

		if (!id) {
			return;
		}

		const file = this.#inline[id];

		if (!file) {
			notify(`Error: invalid file "${id}"`, "error");

			return;
		}

		if (event.target.classList.contains("download")) {
			download(file.name, "text/plain", file.content);

			return;
		}

		previewFile(file);
	}

	#updateReasoningHeight() {
		const height = this.#_reasoning.scrollHeight;

		this.#_reasoning.parentNode.style.setProperty("--height", `${height}px`);

		return height;
	}

	#updateToolHeight() {
		const result = this.#_tool.querySelector(".result"),
			height = result.scrollHeight;

		this.#_tool.style.setProperty("--height", `${height}px`);

		return height;
	}

	async #prepareInlineImages() {
		for (const [key, url] of this.#inlineImagesBlobs.entries()) {
			if (!this.#inlineImages.has(key)) {
				URL.revokeObjectURL(url);

				this.#inlineImagesBlobs.delete(key);
			}
		}

		for (const [key, dataUrl] of this.#inlineImages.entries()) {
			if (this.#inlineImagesBlobs.has(key)) {
				continue;
			}

			try {
				const blob = await convertToJpeg(dataUrl, true),
					url = URL.createObjectURL(blob);

				this.#inlineImagesBlobs.set(key, url);
			} catch { }
		}
	}

	#setupImage(img, iteration = 0) {
		if (img.dataset.setup) {
			return;
		}

		const container = img.closest(".image-wrapper");

		if (!container) {
			return;
		}

		img.dataset.setup = "true";

		const infoBox = make("div", "image-info");

		container.appendChild(infoBox);

		if (iteration > 0) {
			const iterBox = make("div", "image-iteration");

			iterBox.textContent = iteration;

			container.appendChild(iterBox);
		}

		const callback = () => {
			img.classList.add("loaded");

			const w = img.naturalWidth,
				h = img.naturalHeight;

			const maxSize = parseInt($imageResize.value, 10);

			let scale = 1;

			if (maxSize > 0 && (w > maxSize || h > maxSize)) {
				scale = maxSize / Math.max(w, h);
			}

			if (scale < 1) {
				const rw = Math.round(w * scale);
				const rh = Math.round(h * scale);

				infoBox.textContent = `${rw}×${rh} (${w}×${h})`;
			} else {
				infoBox.textContent = `${w}×${h}`;
			}

			scroll();
		};

		if (img.complete) {
			callback();
		} else {
			img.addEventListener("load", callback, {
				once: true,
			});
		}
	}

	async #prepareImages() {
		for (const [dataUrl, url] of this.#imageBlobs.entries()) {
			if (!this.#images.includes(dataUrl)) {
				URL.revokeObjectURL(url);

				this.#imageBlobs.delete(dataUrl);
			}
		}

		for (const image of this.#images) {
			if (!image.startsWith("data:image/") || this.#imageBlobs.has(image)) {
				continue;
			}

			try {
				const url = dataUrlToBlobUrl(image);

				this.#imageBlobs.set(image, url);
			} catch { }
		}
	}

	#revokeImageBlobs() {
		for (const url of this.#imageBlobs.values()) {
			URL.revokeObjectURL(url);
		}

		this.#imageBlobs.clear();

		for (const url of this.#inlineImagesBlobs.values()) {
			URL.revokeObjectURL(url);
		}

		this.#inlineImagesBlobs.clear();
	}

	#morph(from, to) {
		morphdom(from, to, {
			childrenOnly: true,
			onBeforeElUpdated: (current, next) => {
				if (current.matches(".inline-media > audio, .inline-media > video") && current.getAttribute("src") === next.getAttribute("src") && current.dataset.playback) {
					next.dataset.playback = current.dataset.playback;
				}

				if (current.dataset?.youtubeId && current.dataset.youtubeId === next.dataset.youtubeId && current.firstElementChild?.matches("iframe.inline-youtube")) {
					return false;
				}

				if (current.matches("audio, video, iframe.inline-youtube") && current.isEqualNode(next)) {
					return false;
				}
			},
			onBeforeNodeDiscarded: node => {
				if (node.classList?.contains("image-info")) {
					return false;
				}
			},
			onNodeAdded: node => {
				if (node.tagName === "IMG") {
					this.#setupImage(node);
				}
			},
		});
	}

	#patch(name, element, md, noScroll = false, after = null) {
		if (!element.firstChild) {
			const { html, files } = render(md);

			element.innerHTML = html;

			after?.();

			noScroll || scroll();

			this.#inline = files;

			element.querySelectorAll("img").forEach(img => {
				this.#setupImage(img);
			});

			return true;
		}

		this.#pending[name] = md;

		if (this.#patching[name]) {
			return false;
		}

		this.#patching[name] = true;

		schedule(() => {
			const { html, files } = render(this.#pending[name]);

			this.#patching[name] = false;

			this.#inline = files;

			this.#_diff.innerHTML = html;

			this.#morph(element, this.#_diff);

			after?.();

			this.#_diff.innerHTML = "";

			noScroll || scroll();
		});

		return true;
	}

	async #render(only = false, noScroll = false) {
		if (!only || only === "tags") {
			const tags = this.#tags.map(tag => `<div class="tag-${tag}" title="${tag}"></div>`);

			this.#_tags.innerHTML = tags.join("");

			this.#_message.classList.toggle("has-tags", this.#tags.length > 0);
		}

		if (!only || only === "images") {
			await this.#prepareImages();

			for (let x = 0; x < this.#images.length; x++) {
				if (this.#_images.querySelector(`.i-${x}`)) {
					continue;
				}

				const image = this.#images[x],
					url = this.#imageBlobs.get(image) || image;

				const _link = make("a", "image", "image-wrapper", `i-${x}`);

				_link.target = "_blank";
				_link.href = url;

				if (image.startsWith("data:image/")) {
					let imageName = "image.jpg";

					dataUrlFilename(image).then(name => {
						imageName = name;
						_link.download = name;
					});

					const openImage = event => {
						event.preventDefault();
						previewImage(imageName, image);
					};

					_link.target = "";

					_link.addEventListener("click", event => {
						if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
							openImage(event);
						}
					});

					_link.addEventListener("auxclick", event => {
						if (event.button === 1) {
							openImage(event);
						}
					});
				}

				this.#_images.appendChild(_link);

				const _image = make("img");

				if (image.startsWith("data:image/")) {
					_image.style.aspectRatio = getDataUrlAspectRatio(image);
				}

				_image.src = url;

				_link.appendChild(_image);

				this.#setupImage(_image, x + 1);
			}

			this.#_message.classList.toggle("has-images", !!this.#images.length);
		}

		if (!only || only === "tool") {
			if (this.#tool) {
				const { name, args, result, cost, invalid } = this.#tool;

				const _name = this.#_tool.querySelector(".name"),
					_arguments = this.#_tool.querySelector(".arguments"),
					_cost = this.#_tool.querySelector(".cost"),
					_result = this.#_tool.querySelector(".result");

				_name.title = `Show ${name} call result`;
				_name.textContent = name;

				_arguments.title = args;
				_arguments.textContent = args;

				_cost.textContent = cost ? `${formatMoney(cost)}` : "";

				_result.classList.toggle("error", result?.startsWith("error: "));
				_result.innerHTML = render(result ? wrapJSON(result) : "*processing*").html;

				this.#_tool.classList.toggle("invalid", !!invalid);

				this.#_tool.setAttribute("data-tool", name);
			} else {
				this.#_tool.removeAttribute("data-tool");
			}

			this.#_message.classList.toggle("has-tool", !!this.#tool);

			this.#updateToolHeight();
		}

		if (!only || only === "statistics" || only === "tool") {
			const statistics = this.#_statistics;

			statistics.replaceChildren();

			this.#_message.classList.toggle("has-statistics", !!this.#statistics);

			if (this.#statistics) {
				const { provider, model, input, output, cost, cached, cache_write: cacheWrite } = this.#statistics,
					extraCost = this.#tool?.cost || 0;

				if (provider) {
					const label = make("div", "provider");

					label.textContent = `${provider} (${model.split("/").pop()})`;
					statistics.append(label);
				}

				const tokens = make("div", "tokens"),
					inputTokens = make("div", "input"),
					outputTokens = make("div", "output"),
					totalTokens = make("div", "total");

				inputTokens.textContent = formatNumber(input);
				outputTokens.textContent = formatNumber(output);
				totalTokens.textContent = `${formatNumber(input + output)}t`;

				tokens.append(inputTokens, " + ", outputTokens, " = ", totalTokens);
				statistics.append(tokens);

				if (cached || cacheWrite) {
					const cache = make("div", "cache");

					cache.textContent = [
						cached ? `${formatNumber(cached)}t R` : "",
						cacheWrite ? `${formatNumber(cacheWrite)}t W` : "",
					].filter(Boolean).join(" + ");

					cache.ariaLabel = [
						cached ? `${formatNumber(cached)} cached tokens read` : "",
						cacheWrite ? `${formatNumber(cacheWrite)} cache tokens written` : "",
					].filter(Boolean).join(", ");

					statistics.append(cache);
				}

				const price = make("div", "cost");

				price.textContent = extraCost ? `${formatMoney(cost)} + ${formatMoney(extraCost)} = ${formatMoney(cost + extraCost)}` : formatMoney(cost);

				statistics.append(price);
			}
		}

		if (!only || only === "time") {
			if (this.#time) {
				if (this.#ttfr) {
					let _ttfr = this.#_time.querySelector(".ttfr-real");

					if (!_ttfr) {
						_ttfr = make("span", "ttfr-real");

						const _time = this.#_time.querySelector(".time-real");

						if (_time) {
							this.#_time.insertBefore(_ttfr, _time);
						} else {
							this.#_time.appendChild(_ttfr);
						}
					}

					const time = formatMilliseconds(this.#ttfr * 1000);

					_ttfr.title = `Time to first reasoning token: ${time}`;
					_ttfr.textContent = time;
				}

				if (this.#ttft) {
					let _ttft = this.#_time.querySelector(".ttft-real");

					if (!_ttft) {
						_ttft = make("span", "ttft-real");

						const _time = this.#_time.querySelector(".time-real");

						if (_time) {
							this.#_time.insertBefore(_ttft, _time);
						} else {
							this.#_time.appendChild(_ttft);
						}
					}

					let time = this.#ttft,
						prefix = "",
						suffix = "";

					if (this.#ttfr) {
						prefix = "+";
						time -= this.#ttfr;

						suffix = `, time spent reasoning: ${formatMilliseconds(time * 1000)}`;
					}

					_ttft.title = `Time to first completion token: ${formatMilliseconds(this.#ttft * 1000)}${suffix}`;
					_ttft.textContent = `${prefix}${formatMilliseconds(time * 1000)}`;
				}

				let _time = this.#_time.querySelector(".time-real");

				if (!_time) {
					_time = make("span", "time-real");

					this.#_time.appendChild(_time);
				}

				let time = this.#time,
					prefix = "",
					suffix = "";

				if (this.#ttft) {
					prefix = "+";
					time -= this.#ttft;

					suffix = `, time spent completing: ${formatMilliseconds(time * 1000)}`;
				} else if (this.#ttfr) {
					prefix = "+";
					time -= this.#ttfr;

					suffix = `, time spent reasoning: ${formatMilliseconds(time * 1000)}`;
				}

				_time.title = `Total time taken: ${formatMilliseconds(this.#time * 1000)}${suffix}`;
				_time.textContent = `${prefix}${formatMilliseconds(time * 1000)}`;
			} else {
				this.#_time.innerHTML = "";
			}
		}

		if (!only || only === "reasoning") {
			let reasoning = this.#reasoning || "";

			if (this.#reasoningType === "reasoning.summary") {
				reasoning = reasoning.replace(/\s*\*\*([^\n*]+)\*\*\s*/gm, (_match, title) => {
					return `\n\n### ${title}\n`;
				});
			}

			this.#patch("reasoning", this.#_reasoning, reasoning, noScroll, () => {
				this.#updateReasoningHeight();
			});

			this.#_message.classList.toggle("has-reasoning", !!reasoning);
		}

		if (!only || only === "text") {
			let text = this.#text;

			await this.#prepareInlineImages();

			// Replace image placeholders with actual data URLs for display
			for (const hash of this.#inlineImages.keys()) {
				const regex = new RegExp(`!\\[([^\\]]*)\\]\\(${hash}\\.[^)]+\\)`, "g"),
					url = this.#inlineImagesBlobs.get(hash) || "#";

				text = text.replace(regex, `![$1](${url})`);
			}

			if (text && this.#tags.includes("json")) {
				text = `\`\`\`json\n${text}\n\`\`\``;
			}

			const patched = this.#patch("text", this.#_text, text, noScroll, () => {
				this.#renderError();
			});

			this.#_message.classList.toggle("has-text", !!this.#text);

			if (!patched) {
				this.#renderError();
			}
		} else if (this.#error) {
			this.#renderError();
		}

		noScroll || scroll();

		updateScrollButton();
	}

	save() {
		clearTimeout(this.#saveTimeout);
		this.#saveTimeout = setTimeout(() => {
			store("messages", messages.map(message => message.getData(true)).filter(Boolean));
		}, 500);
	}

	#queueRender(type) {
		this.#renderQueued.add(type);

		if (!this.#renderTimeout) {
			this.#renderTimeout = setTimeout(() => {
				for (const entryType of this.#renderQueued) {
					this.#render(entryType);
				}

				this.#renderQueued.clear();

				this.#renderTimeout = null;
			}, 100);
		}
	}

	async calculateTokens() {
		let total = 0;

		if (this.#text) {
			const textTokens = await resolveTokenCount(this.#text);

			this.#textTokens = textTokens || 0;

			total += this.#textTokens;
		} else {
			this.#textTokens = 0;
		}

		if (this.#reasoning) {
			const reasoningTokens = await resolveTokenCount(this.#reasoning);

			this.#reasoningTokens = reasoningTokens || 0;

			total += this.#reasoningTokens;
		} else {
			this.#reasoningTokens = 0;
		}

		for (const file of this.#files) {
			if (!file.tokens) {
				file.tokens = (await resolveTokenCount(file.content)) || 0;
			}

			total += file.tokens;
		}

		if (this.#tool) {
			const toolJson = JSON.stringify(this.#tool),
				toolTokens = await resolveTokenCount(toolJson);

			this.#toolTokens = toolTokens || 0;

			total += this.#toolTokens;
		} else {
			this.#toolTokens = 0;
		}

		total += this.getImageTokens();

		total += 5;

		this.#tokens = total;

		updateChatTokens();

		this.save();

		return total;
	}

	getImageTokens() {
		let total = 0;

		for (const image of this.#images) {
			total += estimateDataUrlTokens(image);
		}

		for (const dataUrl of this.#inlineImages.values()) {
			total += estimateDataUrlTokens(dataUrl);
		}

		return total;
	}

	#tokenTotal(toolTokens) {
		let total = (this.#textTokens || 0) + toolTokens + (this.#reasoningTokens || 0);

		for (const file of this.#files) {
			if (file.tokens) {
				total += file.tokens;
			}
		}

		total += this.getImageTokens();

		total += 5;

		return total;
	}

	getTokens() {
		const total = this.#tokenTotal(this.#toolTokens || 0);

		this.#tokens = total;

		return total;
	}

	async getCompressedTokens() {
		if (this.#compressedToolTokensPromise === undefined) {
			const tool = {
				...this.#tool,
				result: "(result omitted)",
			};

			this.#compressedToolTokensPromise = resolveTokenCount(JSON.stringify(tool));
		}

		const toolTokens = (await this.#compressedToolTokensPromise) || 0;

		return this.#tokenTotal(toolTokens);
	}

	getCost() {
		return (this.#statistics?.cost || 0) + (this.#tool?.cost || 0);
	}

	getCachedTokens() {
		return this.#statistics?.cached || 0;
	}

	getReusableCachedTokens(model, provider) {
		if (this.#statistics?.model !== model.slug || (provider && this.#statistics?.provider !== provider.name)) {
			return 0;
		}

		return (this.#statistics?.cached || 0) + (this.#statistics?.cache_write || 0);
	}

	isAssistant() {
		return this.#role === "assistant";
	}

	isUser() {
		return this.#role === "user";
	}

	hasTool() {
		return !!this.#tool;
	}

	index(offset = 0) {
		const index = messages.findIndex(message => message.#id === this.#id);

		if (index === -1) {
			return false;
		}

		return index + offset;
	}

	mark(state = false) {
		this.#_message.classList.toggle("marked", state);
	}

	markCompressed(state = false) {
		this.#_message.classList.toggle("compressed", state);

		this.#_message.title = state ? "Tool result will be omitted in the next request (compression is on)" : "";
	}

	countImages() {
		return (this.#text.match(/!\[([^\]]*)\]\(/g) || []).length;
	}

	#formatMoneyExact(value) {
		if (!Number.isFinite(value)) {
			return "?";
		}

		if (Math.abs(value) < 0.000001) {
			return `${(value * 100000).toFixed(value === 0 ? 0 : 3)}nct`;
		}

		if (Math.abs(value) < 0.001) {
			return `${(value * 100).toFixed(4)}ct`;
		}

		return `$${value.toFixed(6)}`;
	}

	#buildStatsText() {
		const lines = [];

		lines.push(`role: ${this.#role}`);

		if (this.#iteration) {
			lines.push(`iteration: ${this.#iteration}`);
		}

		if (this.#statistics) {
			const { provider, model, input, output, cost, reasoning, cached, cache_write: cacheWrite } = this.#statistics;

			lines.push(`provider: ${provider || "?"}`);
			lines.push(`model: ${model || "?"}`);
			lines.push(`input_tokens: ${input ?? "?"}`);
			lines.push(`output_tokens: ${output ?? "?"}`);

			if (reasoning) {
				lines.push(`reasoning_tokens: ${reasoning}`);
			}
			if (cached) {
				lines.push(`cached_tokens: ${cached}`);
			}
			if (cacheWrite) {
				lines.push(`cache_write_tokens: ${cacheWrite}`);
			}

			lines.push(`total_tokens: ${(input ?? 0) + (output ?? 0)}`);
			lines.push(`cost: ${this.#formatMoneyExact(cost ?? 0)}`);
		}

		if (this.#tool?.cost) {
			lines.push(`tool_cost: ${this.#formatMoneyExact(this.#tool.cost)}`);
		}

		const extraCost = this.#tool?.cost || 0,
			totalCost = (this.#statistics?.cost || 0) + extraCost;

		if (extraCost > 0) {
			lines.push(`total_cost: ${this.#formatMoneyExact(totalCost)}`);
		}

		lines.push(`estimated_text_tokens: ${this.#textTokens || 0}`);
		lines.push(`estimated_reasoning_tokens: ${this.#reasoningTokens || 0}`);
		lines.push(`estimated_tool_tokens: ${this.#toolTokens || 0}`);
		lines.push(`estimated_image_tokens: ${this.getImageTokens()}`);
		lines.push(`estimated_file_tokens: ${this.#files.reduce((sum, file) => sum + (file.tokens || 0), 0)}`);
		lines.push(`estimated_message_tokens: ${this.getTokens()}`);

		if (this.#time) {
			lines.push(`time_total_seconds: ${this.#time.toFixed(3)}`);
		}

		if (this.#ttfr) {
			lines.push(`time_to_first_reasoning_seconds: ${this.#ttfr.toFixed(3)}`);
		}

		if (this.#ttft) {
			lines.push(`time_to_first_completion_seconds: ${this.#ttft.toFixed(3)}`);
		}

		if (this.#reasoningType) {
			lines.push(`reasoning_type: ${this.#reasoningType}`);
		}

		if (this.#tool?.name) {
			lines.push(`tool: ${this.#tool.name}`);
		}

		if (this.#files.length) {
			lines.push(`files:`);

			for (const file of this.#files) {
				const size = new Blob([file.content]).size;

				lines.push(`  - name: ${file.name}`);
				lines.push(`    size_bytes: ${size}`);
				lines.push(`    estimated_tokens: ${file.tokens ?? "?"}`);
			}
		}

		if (this.#images.length) {
			lines.push(`images: ${this.#images.length}`);
		}

		if (this.#inlineImages.size) {
			lines.push(`inline_images: ${this.#inlineImages.size}`);
		}

		if (this.#tags.length) {
			lines.push(`tags: [${this.#tags.join(", ")}]`);
		}

		return lines.join("\n");
	}

	getData(full = false, expandImages = false) {
		let text = this.#text;

		if (expandImages) {
			const resizePromises = [],
				maxSize = parseInt($imageResize.value, 10);

			for (const [hash, dataUrl] of this.#inlineImages) {
				resizePromises.push(
					resizeDataUrl(dataUrl, maxSize).then(resized => {
						return {
							hash: hash,
							dataUrl: resized,
						};
					})
				);
			}

			return Promise.all(resizePromises).then(results => {
				for (const { hash, dataUrl } of results) {
					const regex = new RegExp(`!\\[([^\\]]*)\\]\\((${hash}\\.[^)]+)\\)`, "g");

					text = text.replace(regex, `![$2](${dataUrl})`);
				}

				return this.#buildData(text, full);
			});
		}

		return this.#buildData(text, full);
	}

	#buildData(text, full) {
		const data = {
			role: this.#role,
			text: text,
		};

		if (this.#tokens && full) {
			data.tokens = this.#tokens;

			if (this.#textTokens !== undefined) {
				data.textTokens = this.#textTokens;
			}

			if (this.#toolTokens !== undefined) {
				data.toolTokens = this.#toolTokens;
			}

			if (this.#reasoningTokens !== undefined) {
				data.reasoningTokens = this.#reasoningTokens;
			}
		}

		if (this.#files.length) {
			data.files = this.#files.map(file => ({
				name: file.name,
				content: file.content,
				tokens: file.tokens,
			}));
		}

		if (this.#tool) {
			data.tool = this.#tool;
		}

		if (this.#reasoning && full) {
			data.reasoning = this.#reasoning;

			if (this.#reasoningType) {
				data.reasoningType = this.#reasoningType;
			}
		}

		if (this.#images.length) {
			data.images = this.#images;
		}

		if (this.#inlineImages.size > 0 && full) {
			data.inlineImages = Array.from(this.#inlineImages.entries());
		}

		if (this.#error && full) {
			data.error = this.#error;
		}

		if (this.#tags.length && full) {
			data.tags = this.#tags;
		}

		if (this.#statistics && full) {
			data.statistics = this.#statistics;
		}

		if (this.#iteration && full) {
			data.iteration = this.#iteration;
		}

		if (this.#time && full) {
			data.time = this.#time;

			if (this.#ttfr) {
				data.ttfr = this.#ttfr;
			}

			if (this.#ttft) {
				data.ttft = this.#ttft;
			}
		}

		if (this.#_message.classList.contains("collapsed") && full) {
			data.collapsed = true;
		}

		if (!data.error && !data.images?.length && !data.files?.length && !data.reasoning && !data.text && !data.tool) {
			return false;
		}

		return data;
	}

	setRole(role) {
		if (this.#role === role) {
			return;
		}

		const oldRole = this.#role;

		this.#role = role;

		this.#_message.classList.remove(oldRole);
		this.#_message.classList.add(role);

		const wrapper = this.#_message.querySelector(".role");

		if (wrapper) {
			wrapper.classList.remove(oldRole);
			wrapper.classList.add(role);
		}

		const attachBtn = this.#_message.querySelector(".attach");

		if (attachBtn) {
			attachBtn.classList.toggle("none", role !== "user");
		} else if (role === "user") {
			const _opts = this.#_message.querySelector(".options"),
				_fileControls = this.#_message.querySelector(".options .file-controls"),
				_optClearFiles = this.#_message.querySelector(".options .clear-files");

			if (_opts && _fileControls) {
				const _attach = make("button", "attach");

				_attach.title = "Add files to this message";

				_fileControls.insertBefore(_attach, _optClearFiles || null);

				_attach.addEventListener("click", () => {
					uploadToMessage(_attach, this);
				});
			}
		}

		const _optRetry = this.#_message.querySelector(".options .retry");

		if (_optRetry) {
			const _assistant = role === "assistant";

			_optRetry.title = _assistant ? "Delete message and messages after this one and try again" : "Delete messages after this one and try again";
		}

		this.save();
	}

	setStatistics(statistics) {
		this.#statistics = statistics;

		this.#render("statistics");
		this.save();
	}

	setIteration(iteration) {
		this.#iteration = iteration;
		this.#_iteration.textContent = iteration;

		this.save();
	}

	setTime(time, ttfr, ttft, final = false) {
		this.#time = time;

		if (ttft && !this.#ttft) {
			this.#ttft = ttft;
		}

		if (ttfr && !this.#ttfr) {
			this.#ttfr = ttfr;
		}

		this.#render("time");

		if (final) {
			this.save();
		}
	}

	addTag(tag) {
		if (this.#tags.includes(tag)) {
			return;
		}

		this.#tags.push(tag);

		this.#render("tags");

		if (tag === "json") {
			this.#render("text");
		}

		this.save();
	}

	addFile(file) {
		if (!file.id) {
			file.id = uid();
		}

		this.#files.push(file);

		const element = buildFileElement(
			file,
			el => {
				const index = this.#files.findIndex(attachment => attachment.id === file.id);

				if (index === -1) {
					return;
				}

				this.#files.splice(index, 1);
				costPause = null;

				el.remove();

				this.#_files.classList.toggle("has-files", !!this.#files.length);
				this.#_message.classList.toggle("has-files", !!this.#files.length);

				this.calculateTokens().then(() => {
					this.save();
				});
			},
			newFile => {
				this.updateFile(file.id, newFile);
			}
		);

		element.dataset.fileId = file.id;
		element.draggable = true;
		element.classList.add("draggable");

		this.#_files.appendChild(element);

		this.#_files.classList.add("has-files");
		this.#_message.classList.add("has-files");

		this.calculateTokens().then(() => {
			this.save();
		});
	}

	async insertInlineImage(dataUrl) {
		if (!this.#editing) {
			this.toggleEdit();
		}

		await insertImageIntoTextarea(dataUrl, this.#_edit);

		this.updateEditHeight();
	}

	async clearFiles(skipConfirm = false) {
		if (!this.#files.length) {
			return;
		}

		const confirmed = skipConfirm || await confirmDialog(`Remove all ${this.#files.length} file${this.#files.length === 1 ? "" : "s"} from this message?`, {
			title: "Remove attachments",
			confirmLabel: "Remove all",
			destructive: true,
		});

		if (!confirmed) {
			return;
		}

		this.#files = [];
		costPause = null;

		this.#_files.replaceChildren();

		this.#_files.classList.remove("has-files");
		this.#_message.classList.remove("has-files");

		this.calculateTokens().then(() => {
			this.save();
		});
	}

	updateFile(fileId, newFile) {
		const index = this.#files.findIndex(attachment => attachment.id === fileId);

		if (index === -1) {
			return;
		}

		const existing = this.#files[index];

		existing.name = newFile.name;
		existing.content = newFile.content;

		if ("tokens" in newFile && Number.isInteger(newFile.tokens)) {
			existing.tokens = newFile.tokens;
		} else {
			delete existing.tokens;
		}

		const _file = this.#_files.children[index],
			_name = _file.querySelector(".name"),
			_meta = _file.querySelector(".tokens"),
			_size = _meta.firstChild;

		_name.title = `FILE ${JSON.stringify(existing.name)} LINES ${lines(existing.content)}`;
		_name.textContent = existing.name;

		_size.textContent = formatBytes(new Blob([existing.content]).size);

		_meta.classList.remove("has-tokens");

		while (_meta.childNodes.length > 1) {
			_meta.removeChild(_meta.lastChild);
		}

		if ("tokens" in existing && Number.isInteger(existing.tokens)) {
			const _tokens = make("div");

			_tokens.textContent = `~${formatNumber(existing.tokens)} tokens`;

			_meta.appendChild(_tokens);
			_meta.classList.add("has-tokens");
		}

		this.calculateTokens().then(() => {
			this.save();
		});
	}

	#setupFileReorder() {
		this.#_files.addEventListener("dragstart", event => {
			const target = event.target.closest(".file");

			if (!target || target.closest("button")) {
				return;
			}

			const fileId = target.dataset.fileId;

			if (!fileId) {
				return;
			}

			target.classList.add("dragging");

			event.dataTransfer.effectAllowed = "move";

			try {
				event.dataTransfer.setData("text/plain", fileId);
			} catch { }
		});

		this.#_files.addEventListener("dragover", event => {
			const dragging = this.#_files.querySelector(".file.dragging");

			if (!dragging) {
				return;
			}

			const target = event.target.closest(".file");

			if (!target) {
				event.preventDefault();
				event.dataTransfer.dropEffect = "move";

				this.#_files.appendChild(dragging);

				return;
			}

			if (target === dragging) {
				return;
			}

			event.preventDefault();
			event.dataTransfer.dropEffect = "move";

			const rect = target.getBoundingClientRect(),
				before = event.clientY < rect.top + rect.height / 2;

			this.#_files.insertBefore(dragging, before ? target : target.nextSibling);
		});

		this.#_files.addEventListener("drop", event => {
			if (!this.#_files.querySelector(".file.dragging")) {
				return;
			}

			event.preventDefault();

			this.#finalizeFileReorder();
		});

		this.#_files.addEventListener("dragend", () => {
			this.#finalizeFileReorder();
		});
	}

	#finalizeFileReorder() {
		const dragging = this.#_files.querySelector(".file.dragging");

		if (dragging) {
			dragging.classList.remove("dragging");
		}

		const orderedIds = Array.from(this.#_files.querySelectorAll(".file"))
			.map(el => el.dataset.fileId)
			.filter(Boolean);

		if (!orderedIds.length) {
			return;
		}

		const newOrder = [];

		for (const fileId of orderedIds) {
			const match = this.#files.find(file => file.id === fileId);

			if (match) {
				newOrder.push(match);
			}
		}

		if (newOrder.length !== this.#files.length) {
			return;
		}

		const unchanged = newOrder.every((file, index) => file === this.#files[index]);

		if (unchanged) {
			return;
		}

		this.#files = newOrder;

		this.save();
	}

	setLoading(loading) {
		if (this.#loading === loading) {
			return;
		}

		this.#loading = loading;

		this.#_message.classList.toggle("loading", this.#loading);
	}

	setRetry(retry) {
		if (!retry && this.#_retryLabel.hidden) {
			return;
		}

		this.#_retryLabel.hidden = !retry;
		this.#_retryLabel.textContent = retry ? `Upstream rate limit - retry ${retry.attempt}/${retry.total} (${Math.ceil(retry.delay_ms / 1000)}s delay)` : "";
	}

	setState(state) {
		if (this.#state === state) {
			return;
		}

		if (this.#state) {
			this.#_message.classList.remove(this.#state);
		}

		this.#_message.classList.toggle("busy", state && state !== "editing");

		if (state) {
			this.#_message.classList.add(state);
		} else {
			if (this.#tool && !this.#tool.result) {
				this.#tool.result = "failed to run tool";

				this.#render("tool");
			}
		}

		this.#state = state;
	}

	setTool(tool) {
		this.#tool = tool;

		this.#compressedToolTokensPromise = undefined;

		this.#queueRender("tool");
		this.save();
	}

	addImage(image) {
		this.#images.push(image);

		this.#queueRender("images");
		this.save();
	}

	addInlineImage(hash, dataUrl) {
		this.#inlineImages.set(hash, dataUrl);

		this.#prepareInlineImages();
	}

	getEditTextarea() {
		return this.#_edit;
	}

	addReasoning(chunk) {
		this.#reasoning += chunk;

		this.#queueRender("reasoning");
		this.save();
	}

	setReasoningType(type) {
		this.#reasoningType = type;

		this.#queueRender("reasoning");
		this.save();
	}

	addText(text) {
		this.#text += text;

		if (this.#role === "assistant") {
			const imageRegex = /!\[([^\]]*)\]\(([a-f0-9]{8})\.[^)]+\)/g;

			let match;

			while ((match = imageRegex.exec(this.#text)) !== null) {
				const hash = match[2];

				for (const msg of messages) {
					if (msg.isUser() && msg.#inlineImages.has(hash)) {
						this.#inlineImages.set(hash, msg.#inlineImages.get(hash));

						break;
					}
				}
			}
		}

		this.#queueRender("text");
		this.save();
	}

	hasImageTags() {
		return this.#text.includes("![");
	}

	isEmpty() {
		if (this.#text.trim().length) {
			return false;
		}

		if (this.#images.length) {
			return false;
		}

		return !this.#tool;
	}

	setError(error) {
		if (typeof error === "object") {
			if ("Message" in error) {
				error = error.Message;
			} else {
				error = JSON.stringify(error);
			}
		}

		this.#error = error || "Something went wrong";

		this.#_message.classList.add("errored");
		this.#renderError();

		this.save();
	}

	#renderError() {
		if (!this.#error) {
			this.#_error?.remove();
			this.#_error = null;
			this.#_message.classList.remove("errored");

			return;
		}

		if (!this.#_error) {
			this.#_error = make("div", "error");
		}

		this.#_error.innerHTML = renderInline(this.#error);
		this.#_message.classList.add("errored");

		if (this.#_error.parentNode !== this.#_text.parentNode || this.#_error.previousElementSibling !== this.#_text) {
			this.#_text.after(this.#_error);
		}
	}

	stopEdit() {
		if (!this.#editing) {
			return;
		}

		this.toggleEdit();
	}

	updateEditHeight() {
		this.#_edit.style.height = "";
		this.#_edit.style.height = `${Math.max(100, this.#_edit.scrollHeight)}px`;
	}

	toggleEdit() {
		this.#editing = !this.#editing;

		if (this.#editing) {
			this.#_edit.value = this.#text;

			this.setState("editing");

			this.updateEditHeight();

			this.#_edit.focus();
		} else {
			const newText = this.#_edit.value;

			if (this.#text === newText) {
				this.setState(false);

				this.#render(false, true);

				scroll();

				updateScrollButton();

				return;
			}

			for (const [hash, _dataUrl] of this.#inlineImages) {
				const regex = new RegExp(`\\(${hash}\\.[^)]+\\)`);

				if (!regex.test(newText)) {
					this.#inlineImages.delete(hash);
				}
			}

			this.#text = newText;

			this.setState(false);

			this.#render(false, true);

			this.calculateTokens().then(() => {
				this.save();
			});
		}

		scroll();

		updateScrollButton();
	}

	delete() {
		const index = messages.findIndex(msg => msg.#id === this.#id);

		if (index === -1) {
			return;
		}

		if (this.#audioElement) {
			this.#audioElement.pause();
			this.#audioElement = null;
		}

		if (this.#audioUrl) {
			URL.revokeObjectURL(this.#audioUrl);
			this.#audioUrl = null;
		}

		clearTimeout(this.#saveTimeout);
		clearTimeout(this.#renderTimeout);

		this.#_message.remove();

		this.#revokeImageBlobs();

		messages.splice(index, 1);

		scroll();

		this.save();

		updateChatTokens();

		$messages.dispatchEvent(new Event("scroll"));

		if (messages.length === 0) {
			chatTitle = false;
			chatFilename = false;

			updateTitle();
		} else {
			const userMessages = messages.filter(msg => msg.isUser());

			if (userMessages.length === 0) {
				chatTitle = false;
				chatFilename = false;

				updateTitle();
			}
		}
	}

	toggleSpeak() {
		if (this.#audioState === "playing") {
			this.pauseSpeak();
		} else if (this.#audioState === "idle") {
			this.triggerSpeak();
		}
	}

	pauseSpeak() {
		if (this.#audioElement) {
			this.#audioElement.pause();
		}

		this.#audioState = "idle";

		if (this.#_optSpeak) {
			this.#_optSpeak.classList.remove("playing");
			this.#_optSpeak.title = "Read message out loud";
		}
	}

	async triggerSpeak(forceRefresh = false) {
		if (forceRefresh) {
			this.pauseSpeak();

			if (this.#audioUrl) {
				URL.revokeObjectURL(this.#audioUrl);

				this.#audioUrl = null;
			}

			this.#audioBlob = null;

			if (this.#_optSpeakDownload) {
				this.#_optSpeakDownload.style.display = "none";
			}

			if (this.#_optSpeakRefresh) {
				this.#_optSpeakRefresh.style.display = "none";
			}
		}

		if (this.#audioBlob) {
			this.playSpeak();

			return;
		}

		const ttsModel = load("tts-model"),
			ttsVoice = load("tts-voice");

		if (!ttsModel || !ttsVoice) {
			notify("Please select a Voice Model and Voice in Settings first.", "error");

			return;
		}

		this.#audioState = "loading";

		if (this.#_optSpeak) {
			this.#_optSpeak.classList.add("loading");
			this.#_optSpeak.title = "Generating voice...";
		}

		try {
			const textToRead = this.#text.trim();

			if (!textToRead) {
				throw new Error("Message content is empty.");
			}

			const audioData = await generateTTS($proxy.value, ttsModel, ttsVoice, textToRead),
				blob = new Blob([audioData.audio], { type: audioData.content_type });

			this.#audioBlob = blob;
			this.#audioUrl = URL.createObjectURL(blob);

			if (this.#_optSpeakDownload) {
				this.#_optSpeakDownload.style.display = "block";
			}
			if (this.#_optSpeakRefresh) {
				this.#_optSpeakRefresh.style.display = "block";
			}

			this.playSpeak();
		} catch (err) {
			console.error(err);

			notify(`Failed to generate TTS: ${err.message}`, "error");

			this.#audioState = "idle";

			if (this.#_optSpeak) {
				this.#_optSpeak.classList.remove("loading");
				this.#_optSpeak.title = "Read message out loud";
			}
		}
	}

	playSpeak() {
		this.#audioState = "playing";

		if (this.#_optSpeak) {
			this.#_optSpeak.classList.remove("loading");
			this.#_optSpeak.classList.add("playing");
			this.#_optSpeak.title = "Pause voice playback";
		}

		if (!this.#audioElement) {
			this.#audioElement = new Audio();

			this.#audioElement.addEventListener("ended", () => {
				this.pauseSpeak();
			});
		}

		this.#audioElement.src = this.#audioUrl;

		this.#audioElement.play().catch(err => {
			console.error(err);

			notify("Playback failed: browser blocked autoplay or audio format unsupported.", "error");

			this.pauseSpeak();
		});
	}

	downloadSpeak() {
		if (!this.#audioBlob) {
			return;
		}

		const mimeType = (this.#audioBlob.type || "").toLowerCase();

		let extension = "mp3";

		if (mimeType.includes("wav")) {
			extension = "wav";
		} else if (mimeType.includes("ogg")) {
			extension = "ogg";
		} else if (mimeType.includes("webm")) {
			extension = "webm";
		} else if (mimeType.includes("flac")) {
			extension = "flac";
		}

		const a = document.createElement("a");

		a.href = this.#audioUrl;
		a.download = `voice-${this.#id}.${extension}`;

		document.body.appendChild(a);

		a.click();

		document.body.removeChild(a);
	}
}

async function json(url) {
	try {
		const response = await fetch(url);

		if (!response.ok) {
			throw new Error(response.statusText);
		}

		return await response.json();
	} catch (err) {
		console.error(err);

		return false;
	}
}

async function streamReader(response) {
	if (!response.ok) {
		const err = await response.json().catch(() => null);

		if (err?.error === "unauthorized") {
			showLogin();
		}

		throw new Error(err?.error || (response.status === 410 ? "Stream expired." : response.statusText));
	}

	return response.body.getReader();
}

async function resumeStream(token, offset, deadline, signal) {
	while (Date.now() < deadline) {
		signal?.throwIfAborted();

		const controller = new AbortController(),
			timeout = setTimeout(() => controller.abort(), Math.min(3000, deadline - Date.now()));

		try {
			const response = await fetch("/-/stream", {
				cache: "no-store",
				headers: {
					"X-Stream-Token": token,
					"X-Stream-Offset": String(offset),
				},
				signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
			});

			if (response.status < 500) {
				return streamReader(response);
			}
		} catch {
			signal?.throwIfAborted();
		} finally {
			clearTimeout(timeout);
		}

		await new Promise(resolve => setTimeout(resolve, 500));
	}

	throw new Error("Could not reconnect to the stream.");
}

async function stream(url, options, callback, cursor = { offset: 0 }) {
	let reader, aborted, completed;

	try {
		if (cursor.token) {
			reader = await resumeStream(cursor.token, cursor.offset, Date.now() + 15000, options.signal);
		} else {
			const response = await fetch(url, options);

			reader = await streamReader(response);
			cursor.token = response.headers.get("X-Stream-Token");
		}

		const token = cursor.token;

		let deadline = 0,
			buffer = new Uint8Array();

		while (true) {
			let result;

			// Two missed heartbeats can mean a dead connection with no read error.
			const idle = token && setTimeout(() => reader.cancel().catch(() => { }), 10000);

			try {
				result = await reader.read();
			} catch (err) {
				if (!token || options.signal?.aborted) {
					throw err;
				}
			} finally {
				clearTimeout(idle);
			}

			if (!result || result.done) {
				if (!token) {
					return;
				}

				// Only complete frames count. Replay any partial frame from its start.
				deadline ||= Date.now() + 15000;
				reader = await resumeStream(token, cursor.offset, deadline, options.signal);
				buffer = new Uint8Array();

				continue;
			}

			const value = result.value,
				read = new Uint8Array(buffer.length + value.length);

			read.set(buffer);
			read.set(value, buffer.length);

			buffer = read;

			while (buffer.length >= 5) {
				const type = ChunkType[buffer[0]],
					length = buffer[1] | (buffer[2] << 8) | (buffer[3] << 16) | (buffer[4] << 24);

				if (buffer.length < 5 + length) {
					break;
				}

				deadline = 0;

				if (type === "done") {
					completed = true;

					return;
				}

				const packed = buffer.subarray(5, 5 + length);

				buffer = buffer.subarray(5 + length);

				if (type === "alive") {
					continue;
				}

				cursor.offset++;

				if (!type) {
					continue;
				}

				let data;

				if (length > 0) {
					try {
						data = streamDecoder.unpack(packed);
					} catch (err) {
						console.warn("bad chunk data", packed);
						console.warn(err);
					}
				}

				callback({
					type: type,
					data: data,
				});
			}
		}
	} catch (err) {
		if (options.signal?.aborted || err.name === "AbortError") {
			aborted = true;

			return;
		}

		console.error(err);

		callback({
			type: "error",
			data: err.message,
		});
	} finally {
		if (cursor.detached) {
			return;
		}

		if (cursor.token && (completed || options.signal?.aborted)) {
			fetch("/-/stream", {
				method: "DELETE",
				headers: { "X-Stream-Token": cursor.token },
			}).catch(() => { });
		}

		callback(aborted ? "aborted" : "done");
	}
}

async function generateTTS(proxy, model, voice, input) {
	const modelData = audioModels[model];

	if (!modelData) {
		throw new Error("Unknown voice model.");
	}

	let audioData = null,
		errorMsg = null;

	await new Promise((resolve, reject) => {
		stream(
			"/-/tts",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					proxy: proxy,
					model: modelData.slug,
					voice: voice,
					input: input,
				}),
			},
			chunk => {
				if (chunk === "done" || chunk === "aborted") {
					if (errorMsg) {
						reject(new Error(errorMsg));
					} else if (!audioData) {
						reject(new Error("No audio data received."));
					} else {
						resolve();
					}

					return;
				}

				if (chunk.type === "error") {
					errorMsg = chunk.data;
				} else if (chunk.type === "audio") {
					audioData = chunk.data;
				}
			}
		).catch(err => {
			reject(err);
		});
	});

	return audioData;
}

let abortCallback;

function abortNow() {
	if (!abortCallback) {
		return false;
	}

	abortCallback();

	return true;
}

async function buildRequest(noPush = false) {
	await waitForCostLimitSave();

	const retry = readRetrySettings();
	if (!retry) {
		throw new Error("Check Automatic Retries in Settings: use whole numbers within the allowed ranges, with maximum delay at least the initial delay.");
	}

	let temperature = parseFloat($temperature.value);

	if (Number.isNaN(temperature) || temperature < 0 || temperature > 2) {
		temperature = 0.85;

		$temperature.value = temperature;
		$temperature.classList.remove("invalid");
	}

	let iterations = parseInt($iterations.value, 10);

	if (Number.isNaN(iterations) || iterations < 1 || iterations > 50) {
		iterations = 3;

		$iterations.value = iterations;
		$iterations.classList.remove("invalid");
	}

	let maxImages = parseInt($maxImages.value, 10);

	if (Number.isNaN(maxImages) || maxImages < 0) {
		maxImages = 8;

		$maxImages.value = maxImages;
		$maxImages.classList.remove("invalid");
	}

	if (!noPush) {
		pushMessage();
	}

	const hasImageTags = messages.some(message => message.isUser() && message.hasImageTags());

	const opts = settings.enabled
		? {
			name: settings.name,
			prompt: settings.prompt,
		}
		: null;

	const expandedMessages = await Promise.all(messages.map(message => message.getData(false, true)));

	const model = models[$model.value];

	if (!model) {
		throw new Error("Unknown model.");
	}

	return {
		proxy: $proxy.value,
		prompt: $prompt.value,
		model: model.slug,
		provider: $providerSorting.value,
		provider_pin: $provider.value,
		session_id: sessionID,
		temperature: temperature,
		iterations: iterations,
		retry: retry,
		tools: {
			images: hasImageTags,
			files: allowFiles,
			json: jsonMode,
			search: searchTool,
			bare: bareMode,
			offline: offlineMode,
		},
		image: {
			resolution: $imageResolution.value,
			resize: $imageResize.value,
			aspect: $imageAspect.value,
			max_images: maxImages,
		},
		reasoning: $reasoningEffort.value,
		compression: compressionMode,
		metadata: {
			timezone: timezone,
			platform: platform,
			settings: opts,
			time: Number.isInteger(timeOverride) ? timeOverride : null,
		},
		messages: expandedMessages.filter(Boolean),
	};
}

function confirmCostLimit(cost, limit) {
	const message = document.createDocumentFragment(),
		description = document.createElement("p"),
		amount = document.createElement("strong"),
		threshold = document.createElement("strong"),
		note = document.createElement("p");

	amount.className = "cost-limit-amount";
	amount.textContent = formatMoney(cost);
	threshold.textContent = formatMoney(limit);

	description.append("The next iteration is estimated to cost ", amount, " in input before cache discounts. This meets or exceeds your ", threshold, " limit.");

	note.className = "cost-limit-note";
	note.textContent = "Automatic cost checks will still apply to subsequent iterations.";

	message.append(description, note);

	return confirmDialog(message, {
		title: "Cost limit warning",
		confirmLabel: "Generate anyway",
		destructive: true,
		className: "cost-limit-dialog",
	});
}

async function generate(cancel = false, noPush = false) {
	if (abortNow() && cancel) {
		return;
	}

	if (generationConfirmationPending) {
		return;
	}

	generationConfirmationPending = true;

	try {
		await waitForCostLimitSave();

		let estimateRequest;

		do {
			estimateRequest = chatTokensRequest + 1;

			await updateChatTokens();
		} while (estimateRequest !== chatTokensRequest);

		const cost = costPause?.cost ?? nextInputCost;

		if (Number.isFinite(cost) && cost >= costLimit) {
			const confirmed = await confirmCostLimit(cost, costLimit);

			if (!confirmed) {
				return;
			}
		}
	} catch (err) {
		notify(`Failed to check generation cost: ${err.message}`, "error");

		return;
	} finally {
		generationConfirmationPending = false;
	}

	resetCostPause();

	const base = messages.length;

	if (!noPush) {
		pushMessage();
	}

	return runGeneration(base);
}

async function runGeneration(base, resume) {
	const controller = new AbortController(),
		cursor = resume?.cursor || { offset: 0 };

	$chat.classList.add("completing");

	const hasUser = !!messages.find(msg => msg.isUser()),
		hasAssistant = !!messages.find(msg => msg.isAssistant());

	let message = resume?.betweenIterations ? null : new Message(resume?.partial || { role: "assistant" });

	message?.setState("preparing");

	setGenerationState("waiting");

	let stopTimeout, timeInterval, started, iteration, receivedReasoning, receivedCompletion, hasContent, hasError;

	function startLoadingTimeout() {
		stopTimeout?.();

		if (!message) {
			return;
		}

		const msg = message,
			timeout = setTimeout(() => {
				msg.setLoading(true);
			}, 1500);

		stopTimeout = () => {
			stopTimeout = null;

			clearTimeout(timeout);

			msg?.setLoading(false);
		};
	}

	let aborted;

	function finish() {
		if (!message) {
			return;
		}

		const msg = message;

		clearInterval(timeInterval);

		if (started) {
			const took = Math.round((Date.now() - started) / 100) / 10;

			msg.setTime(took, false, false);
		}

		msg.setState(false);
		msg.setRetry();

		refreshUsage();

		msg.calculateTokens();

		if (hasError || !hasContent) {
			setGenerationState("error");
		} else {
			resetGenerationState();
		}

		receivedReasoning = false;
		receivedCompletion = false;
		hasContent = false;
		hasError = false;
		started = null;

		message = null;
	}

	function start(data, since = Date.now()) {
		if (started) {
			finish();
		}

		started = since;
		iteration = data;
		hasContent = false;

		setGenerationState("waiting");

		const total = data?.total || 1;

		if (!message) {
			message = new Message({ role: "assistant" });
		}

		message.setIteration(total > 1 ? `${data.iteration}/${total}` : "1/1");

		message.setState("waiting");

		if (bareMode) {
			message.addTag("bare");
		}

		if (jsonMode) {
			message.addTag("json");
		}

		if (searchTool) {
			message.addTag("search");
		}

		timeInterval = setInterval(() => {
			if (!message) {
				return;
			}

			const took = Math.round((Date.now() - started) / 100) / 10;

			message.setTime(took, receivedReasoning ? took : false, receivedCompletion ? took : false);
		}, 100);
	}

	abortCallback = () => {
		abortCallback = null;
		aborted = true;

		controller.abort();

		stopTimeout?.();

		if (message && !started && !hasError) {
			message.delete();
			message = null;

			resetGenerationState();
		}

		finish();

		$chat.classList.remove("completing");

		if (!chatTitle && !titleController) {
			refreshTitle();
		}
	};

	let body = resume?.request;

	try {
		body ??= await buildRequest(true);
	} catch (err) {
		if (aborted) {
			return;
		}

		hasError = true;
		message.setError(err.message);

		abortCallback();

		return;
	}

	if (aborted) {
		return;
	}

	if (resume?.started) {
		start(resume.iteration, resume.started);

		receivedReasoning = !!resume.partial?.reasoning;
		receivedCompletion = !!(resume.partial?.text || resume.partial?.images || resume.partial?.tool);
		hasContent = !message.isEmpty();
		hasError = !!resume.partial?.error;
	}

	if (!resume && (!chatTitle || (hasUser && !hasAssistant))) {
		refreshTitle();
	}

	// Chat saves are debounced. Keep the pending turn and its exact frame cursor together.
	function checkpoint(event) {
		if (event.persisted || !cursor.token) {
			return;
		}

		const turn = messages.slice(base, message ? -1 : undefined);

		try {
			sessionStorage.setItem("whiskr-stream", JSON.stringify({
				session: sessionID,
				expires: Date.now() + 15000,
				cursor: cursor,
				request: {
					model: body.model,
					provider_pin: body.provider_pin,
				},
				base: base,
				turn: turn.map(msg => msg.getData(true)).filter(Boolean),
				partial: message?.getData(true),
				betweenIterations: !message,
				started: started,
				iteration: iteration,
			}));
		} catch {
			// Storage may be disabled or full.
		}

		cursor.detached = true;
		controller.abort();
	}

	window.addEventListener("pagehide", checkpoint, { signal: controller.signal });

	warnOnExit(controller.signal);

	stream(
		"/-/chat",
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
			},
			body: resume ? undefined : JSON.stringify(body),
			signal: controller.signal,
		},
		chunk => {
			if (aborted) {
				return;
			}

			if (chunk === "done" || chunk === "aborted") {
				if (message && !started && !hasError) {
					hasError = true;
					message.setError("No response received from the server.");
				}

				abortCallback();

				return;
			}

			stopTimeout?.();

			if (chunk.type !== "retry") {
				message?.setRetry();
			}

			switch (chunk.type) {
				case "start":
					start(chunk.data);

					break;
				case "end":
					finish();

					break;
				case "cost_limit":
					finish();
					resetGenerationState();

					costPause = {
						cost: chunk.data.cost,
						limit: chunk.data.limit,
						message: messages.at(-1),
						model: body.model,
						provider: body.provider_pin || "",
					};

					updateCostWarning();

					break;
				case "retry":
					setGenerationState("waiting");

					message.setState("waiting");
					message.setRetry(chunk.data);

					break;
				case "usage":
					message.setStatistics(chunk.data);

					updateChatTokens();

					break;
				case "tool":
					receivedCompletion = true;

					setGenerationState("tooling");

					message.setState("tooling");
					message.setTool(chunk.data);

					hasContent = !message.isEmpty();

					if (chunk.data?.done) {
						finish();
					} else {
						return; // prevent loading bar
					}

					break;
				case "image":
					receivedCompletion = true;

					setGenerationState("tooling");

					message.addImage(chunk.data);

					hasContent = !message.isEmpty();

					break;
				case "reason":
					receivedReasoning = true;

					if (!hasContent) {
						setGenerationState("reasoning");
					}

					message.setState("reasoning");
					message.addReasoning(chunk.data);

					break;
				case "reason_type":
					receivedReasoning = true;

					message.setReasoningType(chunk.data);

					break;
				case "text":
					receivedCompletion = true;

					setGenerationState("completing");

					message.setState("receiving");
					message.addText(chunk.data);

					hasContent = !message.isEmpty();

					break;
				case "error":
					hasError = true;

					setGenerationState("error");

					if (message) {
						message.setError(chunk.data);
					} else {
						notify(chunk.data, "error");
					}

					break;
			}

			startLoadingTimeout();
		},
		cursor
	);
}

function warnOnExit(signal) {
	const listeners = { signal: signal };

	let leaving = false;

	window.navigation?.addEventListener("navigate", event => {
		leaving = !event.destination.sameDocument && event.navigationType !== "reload";
	}, listeners);

	window.addEventListener("keydown", event => {
		leaving = ((event.ctrlKey || event.metaKey) && event.code === "KeyW") || (event.altKey && event.key === "F4");

		if (leaving) {
			setTimeout(() => {
				leaving = false;
			}, 1000);
		}
	}, listeners);

	window.addEventListener("beforeunload", event => {
		// A toolbar reload can look identical to a tab close. Only warn on a known exit.
		if (leaving) {
			leaving = false;

			event.preventDefault();
			event.returnValue = "";
		}
	}, listeners);
}

function takeStream() {
	try {
		const saved = sessionStorage.getItem("whiskr-stream");

		sessionStorage.removeItem("whiskr-stream");

		if (saved && performance.getEntriesByType("navigation")[0]?.type === "reload") {
			const resume = JSON.parse(saved);

			if (resume.cursor?.token && resume.session === load("session-id") && resume.expires > Date.now()) {
				return resume;
			}
		}
	} catch {
		// A missing checkpoint falls back to the last saved chat.
	}
}

let titleController;

async function refreshTitle() {
	if (titleController) {
		titleController.abort();
	}

	if (!chatTitleEnabled) {
		return;
	}

	titleController = new AbortController();

	const body = {
		title: chatTitle || null,
		filename: chatFilename || null,
		messages: messages.map(message => message.getData()).filter(Boolean),
	};

	if (!body.messages.length) {
		chatTitle = false;
		chatFilename = false;

		updateTitle();

		return;
	}

	$title.classList.add("refreshing");

	try {
		const response = await fetch("/-/title", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
			},
			body: JSON.stringify(body),
			signal: titleController.signal,
		}),
			result = await response.json();

		if (!response.ok || !result?.title) {
			throw new Error(result?.error || response.statusText);
		}

		chatTitle = result.title;
		chatFilename = result.file;

		refreshUsage();
	} catch (err) {
		if (err.name === "AbortError") {
			return;
		}

		console.error(err);

		notify(err, "error");
	}

	titleController = null;

	updateTitle();

	$title.classList.remove("refreshing");
}

async function login() {
	const username = $username.value.trim(),
		password = $password.value.trim();

	if (!username || !password) {
		throw new Error("missing username or password");
	}

	const data = await fetch("/-/auth", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			username: username,
			password: password,
		}),
	}).then(response => response.json());

	if (!data?.authenticated) {
		throw new Error(data.error || "authentication failed");
	}

	refreshUsage();
	syncSettings();
}

function showLogin() {
	$password.value = "";

	$authentication.classList.add("open");
}

function initFloaters() {
	const $floaters = document.getElementById("floaters"),
		colors = ["#8aadf4", "#c6a0f6", "#8bd5ca", "#91d7e3", "#b7bdf8"],
		count = Math.floor((window.outerHeight * window.outerWidth) / 98000);

	function rand(a, b, rnd = false) {
		const num = Math.random() * (b - a) + a;

		if (rnd) {
			return Math.floor(num);
		}

		return num;
	}

	function place(el, init = false) {
		el.style.setProperty("--x", `${rand(0, 100).toFixed(4)}vw`);
		el.style.setProperty("--y", `${rand(0, 100).toFixed(4)}vh`);

		if (init) {
			return;
		}

		const time = rand(140, 160);

		el.style.setProperty("--time", `${time.toFixed(2)}s`);

		setTimeout(() => {
			place(el);
		}, time * 1000);
	}

	for (let i = 0; i < count; i++) {
		const el = document.createElement("div");

		el.className = "floater";

		el.style.setProperty("--size", `${rand(2, 4, true)}px`);
		el.style.setProperty("--color", colors[rand(0, colors.length, true)]);

		$floaters.appendChild(el);

		place(el, true);

		setTimeout(
			() => {
				place(el);
			},
			rand(0, 1000, true)
		);
	}
}

let usageController;

async function refreshUsage() {
	usageController?.abort();

	const controller = new AbortController();

	usageController = controller;

	$total.classList.add("loading");

	try {
		const response = await fetch("/-/usage", {
			signal: controller.signal,
		}),
			data = await response.json();

		if (!data || data.error) {
			throw new Error(data?.error || response.statusText);
		}

		totalUsage = data;

		updateTotalUsage();
	} catch (err) {
		if (!controller.signal.aborted) {
			notify(`Failed to refresh usage: ${err.message}`, "error");

			usageController = null;
		}
	} finally {
		if (!controller.signal.aborted) {
			$total.classList.remove("loading");
		}
	}
}

function setupSettingsIndicators() {
	const syncedControls = new Set();

	for (const preference of Object.values(preferenceControls)) {
		syncedControls.add(preference.control.id);
	}

	for (const label of $settingsModal.querySelectorAll(".form-group label, #settings-personalization-section h4")) {
		const synced = syncedControls.has(label.htmlFor),
			icon = document.createElement("span"),
			description = synced ? "Synced with your user settings on the server" : "Stored only in this browser";

		icon.className = `setting-storage ${synced ? "synced" : "local"}`;
		icon.title = description;
		icon.tabIndex = 0;
		icon.setAttribute("role", "img");
		icon.setAttribute("aria-label", description);
		label.append(icon);
	}
}

function updateVoicesList() {
	const selectedModel = audioModels[$ttsModel.value];

	$ttsVoice.replaceChildren();

	for (const voice of selectedModel?.voices || []) {
		const option = document.createElement("option");

		option.value = voice;
		option.textContent = voice;
		$ttsVoice.append(option);
	}

	const storedVoice = load("tts-voice", ""),
		voice = selectedModel?.voices?.includes(storedVoice) ? storedVoice : selectedModel?.voices?.[0] || "";

	store("tts-voice", voice);
	$ttsVoice.value = voice;

	const oldDropdown = $ttsVoice.nextElementSibling;

	if (oldDropdown?.classList.contains("dropdown")) {
		oldDropdown.remove();
	}

	dropdown($ttsVoice);
}

function applyPreference(name, value) {
	const preference = preferenceControls[name];

	if (preference.field) {
		store(preference.key, {
			...load(preference.key, {}),
			[preference.field]: value,
		}, true);
	} else {
		store(preference.key, value, true);
	}

	preference.control.value = value;

	switch (name) {
		case "cost_limit":
			restoreCostLimit(value);
			break;
		case "tts_model":
			updateVoicesList();
			break;
		case "theme":
			applyTheme(value);
			break;
		case "provider_sorting":
			updateProviderSorting();
			break;
		case "model_benchmark":
			updateModelBenchmarkDisplay(value);
			break;
		case "image_resize":
			updateAllImageSizes();
			updateChatTokens();
			break;
		case "max_images":
			$maxImages.classList.remove("invalid");
			break;
	}
}

function savePreference(name, value) {
	applyPreference(name, value);
	preferenceRevisions.set(name, (preferenceRevisions.get(name) || 0) + 1);
	pendingPreferences.set(name, value);
	flushPreferences();
}

function flushPreferences() {
	if (!preferencesReady || preferenceSave || !pendingPreferences.size) {
		return preferenceSave;
	}

	preferenceSave = persistPreferences().finally(() => {
		preferenceSave = null;
	});

	return preferenceSave;
}

async function persistPreferences() {
	try {
		while (pendingPreferences.size) {
			const [name, value] = pendingPreferences.entries().next().value,
				revision = preferenceRevisions.get(name),
				response = await storeSetting(name, value);

			if (!response.ok) {
				const reason = (await response.text()).trim();

				throw new Error(reason || response.statusText || `HTTP ${response.status}`);
			}

			if (revision === preferenceRevisions.get(name)) {
				pendingPreferences.delete(name);
			}
		}
	} catch (error) {
		console.error("Failed to save preferences:", error);
		notify(`Settings saved locally, but server sync failed: ${error.message}. Change a setting to retry.`, "error");
	}
}

async function waitForCostLimitSave() {
	if (!pendingPreferences.has("cost_limit")) {
		return;
	}

	await flushPreferences();

	if (pendingPreferences.has("cost_limit")) {
		throw new Error("Save the cost limit in Settings before generating.");
	}
}

function syncPreferences(remote, revisions, pending) {
	const local = {},
		retry = readRetrySettings();

	for (const [name, preference] of Object.entries(preferenceControls)) {
		let value = load(preference.key, preference.fallback);

		if (preference.field) {
			value = retry?.[preference.field] ?? preference.fallback;
		} else if (name === "tts_model" || name === "tts_voice") {
			if (!ttsAvailable || !preference.control.value) {
				continue;
			}

			value = preference.control.value;
		} else if (name === "cost_limit") {
			value = Number(value);

			if (!Number.isFinite(value) || value <= 0) {
				value = preference.fallback;
			}
		} else if (name === "max_images") {
			value = Number(value);

			if (!Number.isSafeInteger(value) || value < 0) {
				value = preference.fallback;
			}
		} else if (!Array.from(preference.control.options).some(option => option.value === value)) {
			value = preference.fallback;
		}

		local[name] = value;
	}

	for (const [name, value] of Object.entries(local)) {
		if (value == null || pending.has(name) || pendingPreferences.has(name) || revisions.get(name) !== preferenceRevisions.get(name)) {
			continue;
		}

		if (remote[name] != null) {
			const preference = preferenceControls[name],
				available = !preference.control.options || Array.from(preference.control.options).some(option => option.value === remote[name]);

			if (available) {
				applyPreference(name, remote[name]);
			}
		} else {
			const selected = name === "tts_voice" ? $ttsVoice.value : value;

			if (name !== "tts_voice" || selected) {
				savePreference(name, selected);
			}
		}
	}

	restoreRetrySettings();

	preferencesReady = true;

	flushPreferences();
}

function storeSetting(name, data) {
	return fetch(`/-/settings/${name}`, {
		method: "PATCH",
		headers: {
			"Content-Type": "application/json",
		},
		body: JSON.stringify(data),
	});
}

async function syncSettings() {
	if (!modelDropdown) {
		return;
	}

	const preferenceSnapshot = new Map(preferenceRevisions),
		pendingSnapshot = new Set(pendingPreferences.keys());

	try {
		const response = await fetch("/-/settings");

		if (!response.ok) {
			throw new Error(response.statusText);
		}

		const remoteSettings = await response.json(),
			remoteFavorites = remoteSettings?.favorites;

		if (Array.isArray(remoteFavorites)) {
			store("model-favorites", remoteFavorites, true);

			modelDropdown.setFavorites(remoteFavorites);
		}

		syncPreferences(remoteSettings || {}, preferenceSnapshot, pendingSnapshot);
	} catch (err) {
		console.error("Failed to sync settings:", err);

		preferencesReady = true;

		flushPreferences();
	}
}

async function loadData() {
	const [_, data] = await Promise.all([connectDB(), json("/-/data")]);

	setupCrossTabSync();

	await refresh(["model-favorites"]);

	settings.enabled = load("s-enabled", true);
	settings.name = load("s-name", "");
	settings.prompt = load("s-prompt", "");

	restoreRetrySettings();
	restoreCostLimit();

	modelBenchmarkMode = normalizeModelBenchmark(load("model-benchmark", "intelligence"));

	$modelBenchmark.value = modelBenchmarkMode;

	$sEnabled.checked = settings.enabled;
	$modalSEnabled.checked = settings.enabled;
	$sName.value = settings.name;
	$sPrompt.value = settings.prompt;

	const personalizationCollapsed = load("personalization-collapsed", false);

	if (personalizationCollapsed && $personalizationBody && $personalizationCollapse) {
		$personalizationBody.classList.add("collapsed");
		$personalizationCollapse.classList.add("collapsed");
	}

	const chatSettingsCollapsed = load("chat-settings-collapsed", false);

	if (chatSettingsCollapsed && $chatSettingsBody && $chatSettingsCollapse) {
		$chatSettingsBody.classList.add("collapsed");
		$chatSettingsCollapse.classList.add("collapsed");
	}

	const sidebarOpen = load("sidebar-open", false);

	if (sidebarOpen) {
		$sidebar.classList.add("open");

		document.body.classList.add("sidebar-open");
	}

	$sidebarTrigger.setAttribute("aria-expanded", sidebarOpen);
	$sidebarTrigger.setAttribute("aria-label", `${sidebarOpen ? "Close" : "Open"} configuration sidebar`);
	$sidebarTrigger.title = `${sidebarOpen ? "Close" : "Open"} configuration sidebar`;

	updatePersonalizationVisualState();

	if (!data) {
		notify("Failed to load data.", "error", true);

		return;
	}

	// title enabled
	chatTitleEnabled = data.config.title;

	if (chatTitleEnabled) {
		document.body.classList.remove("no-title");
	} else {
		document.body.classList.add("no-title");
	}

	updateTitle();

	// render version
	$version.innerHTML = `<a href="https://github.com/coalaura/whiskr" target="_blank">whiskr</a> ${data.version === "dev" ? "dev" : `<a href="https://github.com/coalaura/whiskr/releases/tag/${data.version}" target="_blank">${data.version}</a>`}`;

	if ($sidebarVersion) {
		$sidebarVersion.textContent = data.version;
	}

	// store overheads
	promptOverheads = data.overhead || { files: 0, no_files: 0, search: 0 };

	// usage
	usageType = load("usage-type", "monthly");

	updateTotalUsage();

	// update search availability
	searchAvailable = data.config.search;
	ttsAvailable = data.config.tts;

	if (ttsAvailable) {
		document.querySelectorAll(".tts-only").forEach(el => el.classList.remove("none"));
	} else {
		document.querySelectorAll(".tts-only").forEach(el => el.classList.add("none"));
	}

	// initialize floaters (unless disabled)
	if (!data.config.motion) {
		initFloaters();
	}

	// show login modal
	if (data.config.auth && !data.authenticated) {
		$authentication.classList.add("open");
	} else {
		refreshUsage();
	}

	// render proxies
	if (data.config.proxies.length) {
		$proxy.parentNode.classList.remove("none");

		fillSelect($proxy, data.config.proxies, (el, proxy) => {
			el.textContent = proxy;
			el.value = proxy;
		}, true);

		dropdown($proxy);
	} else {
		$proxy.parentNode.classList.remove("add");
	}

	// render reasoning
	reasoningDropdown = dropdown($reasoningEffort);

	// render models
	const favorites = load("model-favorites", []),
		modelTab = load("model-tab"),
		newTime = Math.round(Date.now() / 1000) - 2 * 7 * 24 * 60 * 60;

	$model.addEventListener("tab", event => {
		const tab = event.detail;

		store("model-tab", tab);
	});

	$model.addEventListener("favorite", event => {
		const newFavorites = event.detail;

		store("model-favorites", newFavorites, true);

		storeSetting("favorites", newFavorites);
	});

	const sortedModels = [
		...data.models.filter(model => !model.is_router),
		...data.models
			.filter(model => model.is_router)
			.sort((a, b) => {
				const author = (a.author || "").localeCompare(b.author || "", undefined, {
					sensitivity: "base",
				});

				if (author !== 0) {
					return author;
				}

				const priceA = Math.max(a.pricing.input || 0, a.pricing.output || 0),
					priceB = Math.max(b.pricing.input || 0, b.pricing.output || 0);

				if (priceA !== priceB) {
					return priceB - priceA;
				}

				return (a.name || "").localeCompare(b.name || "", undefined, {
					sensitivity: "base",
				});
			}),
	];

	fillSelect($model, sortedModels, (el, model) => {
		const separator = "─".repeat(24);

		let image;

		if (model.pricing.image) {
			const { k_1, k_2, k_4 } = model.pricing.image;

			const resolutions = [
				{ label: "1K", price: k_1 },
				{ label: "2K", price: k_2 },
				{ label: "4K", price: k_4 },
			];

			const priceGroups = new Map();

			for (const { label, price } of resolutions) {
				if (price != null) {
					if (!priceGroups.has(price)) {
						priceGroups.set(price, []);
					}

					priceGroups.get(price).push(label);
				}
			}

			image = Array.from(priceGroups.entries())
				.map(([price, labels]) => `${labels.join(", ")}: ${formatMoney(price)}`)
				.join(" | ");
		}

		const cachePricing = [
			model.pricing.cache_read ? `${formatMoney(model.pricing.cache_read)} Read` : "",
			model.pricing.cache_write ? `${formatMoney(model.pricing.cache_write)} Write` : "",
			model.pricing.cache_write_1h ? `${formatMoney(model.pricing.cache_write_1h)} Write (1h)` : "",
		].filter(Boolean).join(" | ");

		el.title = [
			model.name,
			separator,
			`Tags:\t\t${model.tags?.join(", ") || "-"}`,
			`Created:\t\t${formatTimestamp(model.created)}`,
			`Pricing/1M:\t${formatMoney(model.pricing.input)} In | ${formatMoney(model.pricing.output)} Out`,
			...pricingOverrideDetails(model.pricing),
			cachePricing ? `Cache/1M:\t${cachePricing}` : null,
			image ? `Image Gen:\t${image}` : null,
			separator,
			stripMarkdown(model.description),
		]
			.filter(Boolean)
			.join("\n");

		el.value = model.id;
		el.textContent = model.name;

		if ((model.created || 0) >= newTime) {
			el.dataset.new = "yes";
		}

		if (favorites.includes(model.id)) {
			el.dataset.favorite = "yes";
		}

		if (model.author) {
			el.dataset.icon = `/icons/${model.author}.png`;
		} else {
			el.dataset.icon = `/huggingface.png`;
		}

		const maxPrice = Math.max(model.pricing.input, model.pricing.output);

		if (maxPrice >= 40) {
			el.dataset.classes = "super-expensive";
		} else if (maxPrice >= 30) {
			el.dataset.classes = "very-expensive";
		} else if (maxPrice >= 20) {
			el.dataset.classes = "expensive";
		} else if (maxPrice <= 0) {
			el.dataset.classes = "free";
		} else if (maxPrice <= 1) {
			el.dataset.classes = "very-cheap";
		} else if (maxPrice <= 5) {
			el.dataset.classes = "cheap";
		} else {
			el.dataset.classes = "normal";
		}

		el.dataset.classes += ",model";

		const tags = model.tags || [];

		el.dataset.tags = tags.join(",");

		if (model.is_router) {
			el.dataset.tabs = "routers";
			el.dataset.all = "no";
		}

		if (tags.includes("image_gen") && !data.config.images) {
			el.dataset.disabled = "yes";

			disabledModels.push(model.id);
		}

		models[model.id] = model;
		modelList.push(model);
	});

	modelDropdown = dropdown(
		$model,
		6,
		favorites.filter(model => models[model]),
		["routers"]
	);

	updateModelBenchmarkDisplay(modelBenchmarkMode);

	modelDropdown.switchTab(modelTab);

	if (ttsAvailable) {
		const ttsModels = data.audio_models || [];

		$ttsModel.replaceChildren();

		for (const model of ttsModels) {
			const opt = document.createElement("option");

			opt.value = model.id;
			opt.textContent = model.name;
			audioModels[model.id] = model;

			$ttsModel.appendChild(opt);
		}

		let restoredTtsModel = load("tts-model", "");

		if (!restoredTtsModel || !ttsModels.find(mdl => mdl.id === restoredTtsModel)) {
			restoredTtsModel = ttsModels[0]?.id || "";

			store("tts-model", restoredTtsModel);
		}

		$ttsModel.value = restoredTtsModel;

		$ttsModel.addEventListener("change", () => {
			const previousVoice = load("tts-voice", "");

			savePreference("tts_model", $ttsModel.value);

			if ($ttsVoice.value !== previousVoice) {
				savePreference("tts_voice", $ttsVoice.value);
			}
		});

		const oldModelDropdown = $ttsModel.nextElementSibling;

		if (oldModelDropdown?.classList.contains("dropdown")) {
			oldModelDropdown.remove();
		}

		dropdown($ttsModel);

		updateVoicesList();

		$ttsVoice.addEventListener("change", () => {
			savePreference("tts_voice", $ttsVoice.value);
		});

		let previewAudioElement = null,
			previewAudioUrl = null;

		$ttsPreview?.addEventListener("click", async () => {
			const model = $ttsModel.value,
				voice = $ttsVoice.value;

			if (!model || !voice) {
				notify("Please select both a Voice Model and a Voice to preview.", "error");
				return;
			}

			if ($ttsPreview.classList.contains("loading")) {
				return;
			}

			if ($ttsPreview.classList.contains("playing")) {
				if (previewAudioElement) {
					previewAudioElement.pause();
				}

				return;
			}

			if (previewAudioElement) {
				previewAudioElement.pause();

				previewAudioElement = null;
			}

			if (previewAudioUrl) {
				URL.revokeObjectURL(previewAudioUrl);

				previewAudioUrl = null;
			}

			$ttsPreview.classList.add("loading");
			$ttsPreview.title = "Generating preview...";

			try {
				const textToRead = "Hello! This is a preview of the selected voice.";

				const audioData = await generateTTS($proxy.value, model, voice, textToRead),
					blob = new Blob([audioData.audio], { type: audioData.content_type });

				previewAudioUrl = URL.createObjectURL(blob);

				previewAudioElement = new Audio();

				previewAudioElement.addEventListener("ended", () => {
					$ttsPreview.classList.remove("playing");
					$ttsPreview.title = "Preview Voice";
				});

				previewAudioElement.addEventListener("pause", () => {
					$ttsPreview.classList.remove("playing");
					$ttsPreview.title = "Preview Voice";
				});

				previewAudioElement.src = previewAudioUrl;

				$ttsPreview.classList.remove("loading");
				$ttsPreview.classList.add("playing");
				$ttsPreview.title = "Stop preview playback";

				previewAudioElement.play().catch(err => {
					console.error(err);

					$ttsPreview.classList.remove("playing");
					$ttsPreview.title = "Preview Voice";

					notify("Playback failed: browser blocked autoplay or audio format unsupported.", "error");
				});
			} catch (err) {
				console.error(err);

				$ttsPreview.classList.remove("loading");
				$ttsPreview.title = "Preview Voice";

				notify(`Preview failed: ${err.message}`, "error");
			}
		});
	}

	if (!data.config.auth || data.authenticated) {
		await syncSettings();
	}

	// render prompts
	data.prompts.forEach(prompt => (prompt.subtitle = `${formatNumber(prompt.tokens)} tokens`));

	data.prompts.unshift({
		key: "",
		name: "No Prompt",
	});

	fillSelect($prompt, data.prompts, (el, prompt) => {
		el.value = prompt.key;
		el.title = prompt.description;
		el.textContent = prompt.name;

		if (prompt.subtitle) {
			el.dataset.subtitle = prompt.subtitle;
		}

		promptList.push(prompt);
	});

	dropdown($prompt);

	// render saved chats
	renderSavedChats();
}

function clearMessages() {
	abortNow();
	costPause = null;

	while (messages.length) {
		messages[0].delete();
	}

	updateChatTokens();
}

function restore(resume) {
	const resizedHeight = load("resized");

	if (resizedHeight) {
		$chat.style.height = `${resizedHeight}px`;
	}

	$uiTheme.value = load("ui-theme", "catppuccin");

	applyTheme($uiTheme.value);

	$message.value = load("message", "");
	$role.value = load("role", "user");
	$model.value = load("model", modelList.length ? modelList[0].id : "");
	$prompt.value = load("prompt", promptList.length ? promptList[0].key : "");
	$temperature.value = load("temperature", 0.85);
	$iterations.value = load("iterations", 3);
	$providerSorting.value = load("provider", "");
	$modelBenchmark.value = normalizeModelBenchmark(load("model-benchmark", "intelligence"));
	$imageResolution.value = load("image-resolution", "1K");
	$imageResize.value = load("image-resize", "8192");
	$maxImages.value = load("max-images", 8);
	$imageAspect.value = load("image-aspect", "");
	$reasoningEffort.value = load("reasoning-effort", "medium");
	$timeOverride.value = load("time-override", "");
	$exportFormat.value = load("export-format", "whiskr");

	$proxy.value = load("proxy", "");
	$proxy.parentNode.classList.toggle("active", !!$proxy.value);

	exportFormat = $exportFormat.value;

	exportRoles = load("export-roles", ["user", "assistant"]);

	for (const option of $exportRoles.options) {
		option.selected = exportRoles.includes(option.value);
	}

	exportRolesDropdown?.setValues(exportRoles, false);

	updateModelBenchmarkDisplay($modelBenchmark.value);

	updateExportRolesState();

	$timeOverride.dispatchEvent(new Event("input"));

	if (!modelList.find(model => model.id === $model.value && !disabledModels.includes(model.id))) {
		$model.value = modelList.length ? modelList[0].id : "";
	}

	$model.dispatchEvent(new Event("change"));

	reasoningDropdown?.sync();

	const files = load("attachments", []);

	for (const file of files) {
		pushAttachment(file);
	}

	const shouldAllowFiles = !!load("allow-files"),
		shouldJsonMode = !!load("json"),
		shouldSearch = !!load("search"),
		shouldBare = !!load("bare"),
		shouldOffline = !!load("offline"),
		shouldCompression = !!load("compression");

	if (allowFiles !== shouldAllowFiles) {
		$files.click();
	}

	if (jsonMode !== shouldJsonMode) {
		$json.click();
	}

	if (searchTool !== shouldSearch) {
		$search.click();
	}

	if (bareMode !== shouldBare) {
		$bare.click();
	}

	if (offlineMode !== shouldOffline) {
		$offline.click();
	}

	if (compressionMode !== shouldCompression) {
		$compression.click();
	}

	$iterations.parentNode.classList.toggle("none", !shouldSearch);

	setAutoScrolling(!!load("scrolling"));

	const history = load("messages", []),
		saved = resume ? history.slice(0, resume.base).concat(resume.turn) : history;

	saved.forEach(message => {
		new Message(message);
	});

	chatTitle = load("title");
	chatFilename = load("file");
	sessionID = importSessionID(load("session-id")) || createSessionID();

	store("session-id", sessionID, true);

	updateTitle();

	scroll();
}

async function resolveTokenCount(str) {
	try {
		const response = await fetch("/-/tokenize", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				string: str,
			}),
		}),
			data = await response.json();

		if (!response.ok) {
			throw new Error(data?.error || response.statusText);
		}

		return data.tokens;
	} catch (err) {
		console.error(err);
	}

	return false;
}

let attachments = [];

function buildFileElement(file, removeCallback, replaceCallback) {
	// file wrapper
	const _file = make("div", "file");

	// file name
	const _name = make("div", "name");

	_name.title = `FILE ${JSON.stringify(file.name)} LINES ${lines(file.content)}`;
	_name.textContent = file.name;

	_file.appendChild(_name);

	_name.addEventListener("click", () => {
		previewFile(file);
	});

	_name.addEventListener("auxclick", event => {
		if (event.button !== 1) {
			return;
		}

		previewFile(file);
	});

	// metadata overlay (size + tokens)
	const _meta = make("div", "tokens");

	// size line
	const _size = make("div");

	_size.textContent = formatBytes(new Blob([file.content]).size);

	_meta.appendChild(_size);

	// tokens line (if available)
	if ("tokens" in file && Number.isInteger(file.tokens)) {
		const _tokens = make("div");

		_tokens.textContent = `~${formatNumber(file.tokens)} tokens`;

		_meta.appendChild(_tokens);

		_meta.classList.add("has-tokens");
	}

	_file.appendChild(_meta);

	// actions
	const _actions = make("div", "actions");

	// replace button (optional)
	if (replaceCallback) {
		const _replace = make("button", "replace");

		_replace.title = "Replace attachment";

		_replace.addEventListener("click", async () => {
			const files = await selectFile(
				"",
				false,
				fl => {
					if (!fl.name) {
						fl.name = "unknown.txt";
					} else if (fl.name.length > 512) {
						throw new Error("File name too long (max 512 characters)");
					}

					if (!fl.content) {
						throw new Error("File is empty");
					}

					if (fl.content.includes("\0")) {
						throw new Error("File is not a text file");
					}

					if (fl.content.length > 4 * 1024 * 1024) {
						throw new Error("File is too big (max 4MB)");
					}
				},
				msg => notify(msg, "error")
			);

			if (!files) {
				return;
			}

			const newFile = Array.isArray(files) ? files[0] : files;

			newFile.tokens = await resolveTokenCount(newFile.content);

			replaceCallback(newFile);
		});

		_actions.appendChild(_replace);
	}

	// remove button
	const _remove = make("button", "remove");

	_remove.title = "Remove attachment";

	_actions.appendChild(_remove);

	_file.appendChild(_actions);

	_remove.addEventListener("click", () => {
		removeCallback(_file);
	});

	return _file;
}

function pushAttachment(file, message = false) {
	file.id = uid();

	if (message) {
		message.addFile(file);

		return;
	}

	attachments.push(file);

	store("attachments", attachments);

	$attachments.appendChild(
		buildFileElement(file, el => {
			const index = attachments.findIndex(attachment => attachment.id === file.id);

			if (index === -1) {
				return;
			}

			attachments.splice(index, 1);
			costPause = null;

			store("attachments", attachments);

			el.remove();

			$attachments.classList.toggle("has-files", !!attachments.length);

			updateChatTokens();
		})
	);

	$attachments.classList.add("has-files");

	updateChatTokens();
}

function clearAttachments() {
	attachments = [];
	costPause = null;

	$attachments.replaceChildren();
	$attachments.classList.remove("has-files");

	store("attachments", []);

	updateChatTokens();
}

function pushMessage() {
	const text = $message.value.trim();

	if (!text && !attachments.length) {
		return false;
	}

	const usedImages = new Map(),
		imageRegex = /!\[.*?\]\(([a-f0-9]{8})\.[^)]+\)/g;

	let match;

	while ((match = imageRegex.exec(text)) !== null) {
		const hash = match[1];

		if (pendingImages.has(hash)) {
			usedImages.set(hash, pendingImages.get(hash));

			pendingImages.delete(hash);
		}
	}

	$message.value = "";
	store("message", "");

	const message = new Message({
		role: $role.value,
		text: text,
		files: attachments,
		inlineImages: usedImages,
	});

	clearAttachments();
	updateTitle();

	return message;
}

async function uploadToMessage(self, message = false) {
	if (isUploading) {
		return;
	}

	const files = await selectFile(
		"",
		true,
		file => {
			if (!file.name) {
				file.name = "unknown.txt";
			} else if (file.name.length > 512) {
				throw new Error("File name too long (max 512 characters)");
			}

			if (!file.content) {
				throw new Error("File is empty");
			}

			if (file.content.includes("\0")) {
				throw new Error("File is not a text file");
			}

			if (file.content.length > 4 * 1024 * 1024) {
				throw new Error("File is too big (max 4MB)");
			}
		},
		msg => notify(msg, "error"),
		async file => {
			self.classList.add("loading");

			try {
				const dataUrl = await readFileAsDataUrl(file);

				if (message) {
					await message.insertInlineImage(dataUrl);
				} else {
					await insertImageIntoTextarea(dataUrl, $message);
				}
			} finally {
				self.classList.remove("loading");
			}
		}
	);

	if (!files || !files.length) {
		return;
	}

	isUploading = true;

	self.classList.add("loading");

	const promises = [];

	for (const file of files) {
		promises.push(
			resolveTokenCount(file.content).then(tokens => {
				file.tokens = tokens;
			})
		);
	}

	await Promise.all(promises);

	for (const file of files) {
		pushAttachment(file, message);
	}

	self.classList.remove("loading");

	isUploading = false;
}

async function uploadImageInline() {
	if (isUploading) {
		return;
	}

	const input = document.createElement("input");

	input.type = "file";
	input.accept = "image/*";
	input.multiple = true;

	input.onchange = async () => {
		if (!input.files.length) {
			return;
		}

		isUploading = true;
		$upload.classList.add("loading");

		for (const file of input.files) {
			if (!file.type.startsWith("image/")) {
				continue;
			}

			const dataUrl = await readFileAsDataUrl(file);

			await insertImageIntoTextarea(dataUrl, $message);
		}

		$upload.classList.remove("loading");
		isUploading = false;
	};

	input.click();
}

function getChatData(name) {
	const data = {
		proxy: $proxy.value,
		title: name?.trim?.() || chatTitle,
		file: chatFilename,
		session_id: sessionID,
		message: $message.value,
		attachments: attachments,
		role: $role.value,
		model: $model.value,
		provider: $providerSorting.value,
		provider_pin: $provider.value,
		prompt: $prompt.value,
		temperature: $temperature.value,
		iterations: $iterations.value,
		image: {
			resolution: $imageResolution.value,
			resize: $imageResize.value,
			aspect: $imageAspect.value,
			maxImages: $maxImages.value,
		},
		reasoning: $reasoningEffort.value,
		json: jsonMode,
		search: searchTool,
		bare: bareMode,
		offline: offlineMode,
		compression: compressionMode,
		time: $timeOverride.value,
		messages: messages.map(message => message.getData(true)).filter(Boolean),
		savedAt: Date.now(),
	};

	if (!chatTitleEnabled) {
		delete data.title;
		delete data.file;
	}

	return data;
}

function importString(value, fallback = "", maxLength = 4 * 1024 * 1024) {
	if (typeof value === "string") {
		return value.slice(0, maxLength);
	}

	if (typeof value === "number" || typeof value === "boolean") {
		return String(value).slice(0, maxLength);
	}

	return fallback;
}

function importSessionID(value) {
	return importString(value, "", 256).trim();
}

function createSessionID() {
	if (typeof crypto.randomUUID === "function") {
		return crypto.randomUUID();
	}

	return `${uid()}-${uid()}`;
}

function resetSessionID() {
	sessionID = createSessionID();

	store("session-id", sessionID, true);
}

function importBoolean(value, fallback = false) {
	if (typeof value === "boolean") {
		return value;
	}

	if (value === 1 || value === "1" || value === "true") {
		return true;
	}

	if (value === 0 || value === "0" || value === "false") {
		return false;
	}

	return fallback;
}

function importNumber(value, fallback, min, max) {
	const number = typeof value === "number" ? value : Number(value);

	return Number.isFinite(number) && number >= min && number <= max ? number : fallback;
}

function importContent(content) {
	if (typeof content === "string" || typeof content === "number" || typeof content === "boolean") {
		return importString(content);
	}

	if (!Array.isArray(content)) {
		return "";
	}

	return content
		.map(part => {
			if (!part || typeof part !== "object") {
				return "";
			}

			if (part.type === "text" || part.type === "input_text" || part.type === "output_text") {
				return importString(part.text ?? part.content);
			}

			if (part.type === "image_url") {
				const url = typeof part.image_url === "object" ? part.image_url?.url : part.image_url;

				return typeof url === "string" ? `![](${url})` : "";
			}

			return "";
		})
		.join("\n")
		.slice(0, 4 * 1024 * 1024);
}

function importTokenCount(value) {
	return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function importMetric(value) {
	return Number.isFinite(value) && value >= 0 ? value : undefined;
}

function importMessage(message) {
	if (!message || typeof message !== "object") {
		return null;
	}

	let role = importString(message.role).toLowerCase(),
		text = importString(message.text) || importContent(message.content);

	if (role === "developer" || role === "tool") {
		role = "system";
	}

	if (!new Set(["user", "assistant", "system"]).has(role)) {
		return null;
	}

	const data = { role: role, text: text },
		statistics = message.statistics,
		tool = message.tool || message.tool_calls?.[0];

	if (statistics && typeof statistics === "object" && !Array.isArray(statistics)) {
		data.statistics = {
			provider: importString(statistics.provider, "", 256),
			model: importString(statistics.model, "", 256),
			cost: importMetric(statistics.cost) ?? 0,
			input: importTokenCount(statistics.input) ?? 0,
			output: importTokenCount(statistics.output) ?? 0,
			reasoning: importTokenCount(statistics.reasoning) ?? 0,
			cached: importTokenCount(statistics.cached) ?? 0,
			cache_write: importTokenCount(statistics.cache_write) ?? 0,
		};
	}

	if (message.tokens) {
		data.tokens = importTokenCount(message.tokens);
		data.textTokens = importTokenCount(message.textTokens);
		data.toolTokens = importTokenCount(message.toolTokens);
		data.reasoningTokens = importTokenCount(message.reasoningTokens);
	}

	if (message.time) {
		data.time = importMetric(message.time);
		data.ttfr = importMetric(message.ttfr);
		data.ttft = importMetric(message.ttft);
	}

	if (message.iteration) {
		data.iteration = importString(message.iteration, "", 32);
	}

	if (message.reasoning) {
		data.reasoning = importString(message.reasoning);

		if (message.reasoningType) {
			data.reasoningType = importString(message.reasoningType, "", 128);
		}
	}

	if (tool && typeof tool === "object") {
		const functionCall = tool.function && typeof tool.function === "object" ? tool.function : tool,
			name = importString(functionCall.name, "", 256);

		if (name) {
			data.tool = {
				id: importString(tool.id, "", 256),
				name: name,
				args: importString(functionCall.arguments ?? functionCall.args),
				result: importString(tool.result),
				cost: importMetric(tool.cost),
				done: importBoolean(tool.done),
				invalid: importBoolean(tool.invalid),
			};
		}
	}

	if (Array.isArray(message.files)) {
		data.files = message.files
			.filter(file => file && typeof file === "object")
			.map(file => ({
				name: importString(file.name, "Attachment", 512),
				content: importString(file.content, "", 4 * 1024 * 1024),
				tokens: importTokenCount(file.tokens),
			}))
			.filter(file => file.content);
	}

	if (Array.isArray(message.images)) {
		data.images = message.images.filter(image => typeof image === "string" && image.length <= 4 * 1024 * 1024).slice(0, 32);
	}

	if (Array.isArray(message.inlineImages)) {
		data.inlineImages = message.inlineImages
			.filter(entry => Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string" && entry[1].length <= 4 * 1024 * 1024)
			.slice(0, 32);
	}

	if (!data.text && !data.reasoning && !data.files?.length && !data.images?.length && !data.tool) {
		return null;
	}

	return data;
}

function normalizeImport(data) {
	if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.messages)) {
		throw new Error("Expected a Whiskr chat or OpenRouter request with a messages array");
	}

	const isOpenRouter = !Object.hasOwn(data, "savedAt") && !Object.hasOwn(data, "attachments"),
		defaultModel = modelList.length ? modelList[0].id : "",
		defaultPrompt = promptList.length ? promptList[0].key : "",
		model = importString(data.model, defaultModel, 256),
		prompt = importString(data.prompt, defaultPrompt, 128),
		image = data.image && typeof data.image === "object" ? data.image : {},
		reasoning = typeof data.reasoning === "object" ? data.reasoning?.effort : data.reasoning;

	return {
		title: importString(data.title, "", 256),
		file: importString(data.file, "", 128),
		session_id: importSessionID(data.session_id) || createSessionID(),
		message: importString(data.message),
		attachments: Array.isArray(data.attachments)
			? data.attachments
				.filter(file => file && typeof file === "object")
				.map(file => ({ name: importString(file.name, "Attachment", 512), content: importString(file.content) }))
				.filter(file => file.content)
			: [],
		role: ["user", "assistant", "system"].includes(data.role) ? data.role : "user",
		model: modelList.some(item => item.id === model) ? model : defaultModel,
		provider: ["throughput", "latency", "price"].includes(data.provider) ? data.provider : "",
		provider_pin: importString(data.provider_pin, "", 128),
		prompt: promptList.some(item => item.key === prompt) ? prompt : defaultPrompt,
		temperature: importNumber(data.temperature, 0.85, 0, 2),
		iterations: importNumber(data.iterations, 3, 1, 50),
		image: {
			resolution: ["1K", "2K", "4K"].includes(image.resolution) ? image.resolution : "1K",
			resize: ["0", "512", "1024", "1536", "2048", "4096", "8192"].includes(String(image.resize)) ? String(image.resize) : "8192",
			aspect: Array.from($imageAspect.options).some(option => option.value === image.aspect) ? image.aspect : "",
			maxImages: importNumber(image.maxImages ?? image.max_images, 8, 0, 32),
		},
		reasoning: importString(reasoning, "medium", 16),
		json: importBoolean(data.json ?? data.response_format?.type === "json_object"),
		search: importBoolean(data.search),
		bare: isOpenRouter ? true : importBoolean(data.bare),
		offline: importBoolean(data.offline),
		compression: importBoolean(data.compression),
		time: importString(data.time, "", 32),
		messages: data.messages.map(importMessage).filter(Boolean),
	};
}

function getExportMessages(roles = exportRoles) {
	const allowed = new Set(roles);

	return messages
		.map(message => message.getData(true))
		.filter(Boolean)
		.filter(message => allowed.has(message.role));
}

function resolveImageUrl(url, inlineImages = []) {
	let normalized = (url || "").trim();

	if (!normalized) {
		return "";
	}

	if (normalized.startsWith("<") && normalized.endsWith(">")) {
		normalized = normalized.slice(1, -1);
	}

	const hashMatch = normalized.match(/^([a-f0-9]{8})\.[a-z0-9]+$/i);

	if (!hashMatch) {
		return normalized;
	}

	const inlineMap = new Map(inlineImages);

	return inlineMap.get(hashMatch[1]) || normalized;
}

function stripNonDirectImages(text, inlineImages = []) {
	const source = text || "";

	return source
		.replace(markdownImageRegex, (full, _alt, url) => {
			const resolved = resolveImageUrl(url, inlineImages);

			if (/^https?:\/\//i.test(resolved)) {
				return full;
			}

			return "";
		})
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

function stripAndCollectImages(text, inlineImages = []) {
	const found = [];

	const cleaned = (text || "")
		.replace(markdownImageRegex, (full, _alt, url) => {
			const resolved = resolveImageUrl(url, inlineImages);

			if (classifyMediaURL(resolved)) {
				return full;
			}

			if (/^(https?:\/\/|data:image\/)/i.test(resolved)) {
				found.push(resolved);
			}

			return "";
		})
		.replace(/\n{3,}/g, "\n\n")
		.trim();

	return {
		text: cleaned,
		images: found,
	};
}

function escapeHtml(value) {
	return (value || "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function buildMarkdownExport(roles = exportRoles) {
	const assistantOnly = roles.length === 1 && roles[0] === "assistant",
		data = getExportMessages(roles);

	const sections = [];

	if (chatTitleEnabled && chatTitle) {
		sections.push(`# ${chatTitle}`);
	}

	if (data.length === 0) {
		sections.push("_No messages to export._");

		return sections.join("\n\n");
	}

	if (assistantOnly) {
		const content = data.map(message => stripNonDirectImages(message.text, message.inlineImages)).filter(Boolean);

		sections.push(content.length ? content.join("\n\n---\n\n") : "_No messages to export._");

		return sections.join("\n\n");
	}

	for (const message of data) {
		const role = message.role[0].toUpperCase() + message.role.slice(1),
			parts = [`## ${role}`],
			text = stripNonDirectImages(message.text, message.inlineImages);

		parts.push(text || "_No text content._");

		if (message.files?.length) {
			const files = message.files
				.map(file => {
					return `- \`${file.name}\` (${lines(file.content || "")} lines)`;
				})
				.join("\n");

			parts.push(`### Files\n${files}`);
		}

		sections.push(parts.join("\n\n"));
	}

	return sections.join("\n\n---\n\n");
}

function buildHtmlExport(roles = exportRoles) {
	const singleRole = roles.length === 1,
		data = getExportMessages(roles);

	const parts = [];

	if (data.length === 0) {
		parts.push('<div class="empty">No messages to export.</div>');
	} else {
		for (const message of data) {
			const role = message.role[0].toUpperCase() + message.role.slice(1),
				{ text, images } = stripAndCollectImages(message.text, message.inlineImages),
				allImages = [...(message.images || []), ...images],
				uniqueImages = [...new Set(allImages.filter(Boolean))],
				renderedText = text ? render(text).html : "";

			const files = message.files?.length
				? `<div class="files"><h3>Files</h3><ul>${message.files.map(file => `<li><code>${escapeHtml(file.name)}</code> (${lines(file.content || "")} lines)</li>`).join("")}</ul></div>`
				: "";

			const imageHtml = uniqueImages.map(url => `<img loading="lazy" src="${escapeHtml(url)}" alt="${escapeHtml(role)} image" />`).join("\n");

			parts.push(`<section class="message ${escapeHtml(message.role)}">
${singleRole ? "" : `<div class="header">${escapeHtml(role)}</div>`}
<div class="content markdown">${renderedText || '<div class="empty">No text content.</div>'}</div>
${files}
${imageHtml ? `<div class="images">${imageHtml}</div>` : ""}
</section>`);
		}
	}

	const title = chatTitleEnabled && chatTitle ? chatTitle : "Whiskr Export";

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>@import url(https://fonts.googleapis.com/css2?family=Work+Sans:ital,wght@0,400;0,500;0,600;1,400;1,500;1,600&display=swap);:root{color-scheme:dark;--c-base:#24273a;--c-surface0:#363a4f;--c-surface1:#494d64;--c-surface2:#5b6078;--c-text:#cad3f5;--c-subtext:#a5adcb;--c-mauve:#c6a0f6;--c-red:#ed8796;--c-crust:#181926;--c-mantle:#1e2030}*{box-sizing:border-box}body{margin:0;font-family:"Work Sans",ui-sans-serif,system-ui,-apple-system,"Segoe UI","Noto Sans","Helvetica Neue",Arial,sans-serif;background:var(--c-mantle);color:var(--c-text);line-height:1.6;font-size:16px}main{max-width:900px;margin:0 auto;padding:40px 20px;display:flex;flex-direction:column;gap:32px}h1{margin:0 0 16px;font-size:1.8rem;color:var(--c-text);text-align:center;font-weight:600}.message{display:flex;flex-direction:column;gap:8px;max-width:100%}.message .header{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono","Courier New",monospace;font-size:13px;color:var(--c-subtext);text-transform:uppercase;letter-spacing:.05em;font-weight:600;margin-bottom:2px}.content{overflow-wrap:break-word}.content.markdown>*:first-child{margin-top:0}.content.markdown>*:last-child{margin-bottom:0}.content.markdown p{margin:0 0 16px 0}.content.markdown h1,.content.markdown h2,.content.markdown h3,.content.markdown h4,.content.markdown h5,.content.markdown h6{margin:24px 0 12px 0;font-weight:600;color:var(--c-text);line-height:1.3}.content.markdown a{color:var(--c-mauve);text-decoration:none}.content.markdown a:hover{text-decoration:underline}.content.markdown hr{border:none;border-top:1px solid var(--c-surface2);margin:24px 0}.content.markdown pre{background:var(--c-crust);padding:12px 16px;border-radius:6px;overflow-x:auto;border:1px solid var(--c-base);margin:16px 0}.content.markdown pre code{background:#fff0;padding:0;border:none;color:var(--c-text);font-size:14px}.content.markdown code{background:var(--c-crust);border:1px solid var(--c-base);border-radius:4px;padding:2px 6px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono","Courier New",monospace;font-size:14px}.content.markdown ul,.content.markdown ol{margin:0 0 16px 0;padding-left:24px}.content.markdown li{margin:4px 0}.content.markdown blockquote{margin:16px 0;padding:8px 16px;border-left:4px solid var(--c-surface2);background:color-mix(in srgb,var(--c-surface2) 20%,transparent);border-radius:0 6px 6px 0}.content.markdown table{width:100%;border-collapse:collapse;margin:16px 0}.content.markdown th,.content.markdown td{border:1px solid var(--c-surface2);padding:8px 12px;text-align:left}.content.markdown th{background:var(--c-surface1)}.files{margin-top:16px;padding-top:16px;border-top:1px solid var(--c-surface2)}.files h3{margin:0 0 10px;font-size:.95rem;color:var(--c-subtext);font-weight:500}.images{margin-top:16px;display:flex;flex-direction:column;gap:12px}img{max-width:100%;border-radius:6px;display:block}.empty{color:var(--c-overlay2);font-style:italic}</style>
<style>.inline-media{display:block;width:640px;max-width:100%;margin:8px 0}.inline-media audio,.inline-media video,.inline-youtube{display:block;width:100%;border:0;border-radius:6px}.inline-media video{max-height:70vh}.inline-youtube{height:auto;aspect-ratio:16/9}</style>
<style>.media-warning{display:none}.youtube-preview{display:grid;place-items:center;width:100%;padding:0;background:var(--c-crust);border:0;border-radius:6px;cursor:pointer}.youtube-preview img{grid-area:1/1;display:block;width:100%;height:auto;border-radius:inherit}.youtube-preview::before{content:"";grid-area:1/1;z-index:1;border-style:solid;border-width:12px 0 12px 20px;border-color:transparent transparent transparent white}</style>
</head>
<body>
<main>
<h1>${escapeHtml(title)}</h1>
${parts.join("\n")}
</main>
<script>${youtubePlayScript}</script>
</body>
</html>`;
}

function updateExportRolesState() {
	const enabled = exportFormat === "markdown" || exportFormat === "html",
		group = $exportRoles.closest(".export-roles-group");

	$exportRoles.disabled = !enabled;

	group?.classList.toggle("none", !enabled);
}

async function fetchOpenRouterRequest() {
	const body = await buildRequest(true),
		response = await fetch("/-/dump", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
			},
			body: JSON.stringify(body),
		}),
		dumped = await response.json();

	if (!response.ok) {
		throw new Error(dumped?.error || response.statusText);
	}

	return dumped.request;
}

function closeSidebar() {
	$sidebar.classList.remove("open");

	document.body.classList.remove("sidebar-open");
	$sidebarTrigger.setAttribute("aria-expanded", "false");
	$sidebarTrigger.setAttribute("aria-label", "Open configuration sidebar");
	$sidebarTrigger.title = "Open configuration sidebar";

	store("sidebar-open", false);
}

function toggleSidebar() {
	$sidebar.classList.toggle("open");

	document.body.classList.toggle("sidebar-open");

	const sidebarOpen = $sidebar.classList.contains("open");

	$sidebarTrigger.setAttribute("aria-expanded", sidebarOpen);
	$sidebarTrigger.setAttribute("aria-label", `${sidebarOpen ? "Close" : "Open"} configuration sidebar`);
	$sidebarTrigger.title = `${sidebarOpen ? "Close" : "Open"} configuration sidebar`;

	store("sidebar-open", sidebarOpen);
}

function getSavedChats() {
	return load("saved-chats", []);
}

async function saveChatToStorage(name, skipConfirm = false) {
	name = name?.trim();

	if (!name) {
		notify("Please enter a name for the chat", "warning");

		return false;
	}

	const chatData = getChatData(name),
		savedChats = getSavedChats(),
		existingIndex = savedChats.findIndex(chat => chat.name === name);

	if (existingIndex === -1) {
		savedChats.push({
			name: name,
			data: chatData,
		});
	} else {
		const confirmed = skipConfirm || await confirmDialog(`A chat named "${name}" already exists. Overwrite it?`, {
			title: "Overwrite saved chat",
			confirmLabel: "Overwrite",
			destructive: true,
		});

		if (!confirmed) {
			return false;
		}

		savedChats[existingIndex] = {
			name: name,
			data: chatData,
		};
	}

	store("saved-chats", savedChats);

	renderSavedChats();

	notify(`Chat "${name}" saved`, "success");

	return true;
}

function loadChatFromStorage(name) {
	const savedChats = getSavedChats(),
		savedChat = savedChats.find(chat => chat.name === name);

	if (!savedChat) {
		notify(`Chat "${name}" not found`, "error");

		return;
	}

	const data = savedChat.data;

	clearMessages();

	// restore all state
	chatTitle = data.title;
	chatFilename = data.file;
	sessionID = importSessionID(data.session_id) || createSessionID();

	store("title", data.title);
	store("file", data.file);
	store("session-id", sessionID);
	store("message", data.message);
	store("attachments", data.attachments);
	store("role", data.role);
	store("model", data.model);
	store("prompt", data.prompt);
	store("temperature", data.temperature);
	store("iterations", data.iterations);
	store("provider", data.provider);
	store("provider-pin", data.provider_pin);
	store("image-resolution", data.image?.resolution);
	store("image-resize", data.image?.resize);
	store("max-images", data.image?.maxImages);
	store("image-aspect", data.image?.aspect);
	store("reasoning-effort", data.reasoning?.effort);
	store("reasoning-tokens", data.reasoning?.tokens);
	store("time-override", data.time || "");
	store("json", data.json);
	store("search", data.search);
	store("bare", data.bare);
	store("offline", data.offline);
	store("compression", data.compression);
	store("messages", data.messages);

	restore();

	closeSidebar();

	notify(`Loaded chat "${name}"`, "success");
}

function deleteChatFromStorage(name) {
	const savedChats = getSavedChats(),
		filtered = savedChats.filter(chat => chat.name !== name);

	store("saved-chats", filtered);

	renderSavedChats();

	notify(`Deleted chat "${name}"`, "success");
}

function renderSavedChats() {
	const savedChats = getSavedChats();

	$savedChatsList.innerHTML = "";

	if (savedChats.length === 0) {
		const empty = make("div", "empty-state");

		empty.textContent = "No saved chats yet";

		$savedChatsList.appendChild(empty);

		return;
	}

	// sort by saved date, newest first
	const sorted = [...savedChats].sort((a, b) => (b.data.savedAt || 0) - (a.data.savedAt || 0));

	for (const chat of sorted) {
		// main item
		const item = make("div", "saved-chat-item");

		// info wrapper
		const info = make("div", "chat-info");

		// name
		const name = make("div", "chat-name");

		name.textContent = chat.name;

		info.appendChild(name);

		// meta
		const meta = make("div", "chat-date"),
			date = chat.data.savedAt ? new Date(chat.data.savedAt).toLocaleDateString() : "Unknown date",
			messageCount = chat.data.messages?.length || 0;

		meta.textContent = `${date} - ${messageCount} messages`;

		info.appendChild(meta);

		// actions wrapper
		const actions = make("div", "chat-actions");

		// load chat
		const loadBtn = make("button", "load-chat");

		loadBtn.title = "Load this chat";

		loadBtn.addEventListener("click", event => {
			event.stopPropagation();

			loadChatFromStorage(chat.name);
		});

		actions.appendChild(loadBtn);

		// overwrite chat
		const overwriteBtn = make("button", "overwrite-chat");

		overwriteBtn.title = "Overwrite with current chat";

		overwriteBtn.addEventListener("click", async event => {
			event.stopPropagation();

			const confirmed = await confirmDialog(`Overwrite saved chat "${chat.name}" with the current chat?`, {
				title: "Overwrite saved chat",
				confirmLabel: "Overwrite",
				destructive: true,
			});

			if (confirmed) {
				await saveChatToStorage(chat.name, true);
			}
		});

		actions.appendChild(overwriteBtn);

		// delete chat
		const deleteBtn = make("button", "delete-chat");

		deleteBtn.title = "Delete this chat";

		deleteBtn.addEventListener("click", async event => {
			event.stopPropagation();

			const confirmed = await confirmDialog(`Delete saved chat "${chat.name}"?`, {
				title: "Delete saved chat",
				confirmLabel: "Delete",
				destructive: true,
			});

			if (confirmed) {
				deleteChatFromStorage(chat.name);
			}
		});

		actions.appendChild(deleteBtn);

		// append
		item.appendChild(info);
		item.appendChild(actions);

		item.addEventListener("click", () => {
			loadChatFromStorage(chat.name);
		});

		$savedChatsList.appendChild(item);
	}
}

$total.addEventListener("click", () => {
	switch (usageType) {
		case "total":
			usageType = "daily";

			break;
		case "monthly":
			usageType = "total";

			break;
		case "weekly":
			usageType = "monthly";

			break;
		case "daily":
			usageType = "weekly";

			break;
	}

	store("usage-type", usageType);

	updateTotalUsage();
});

$total.addEventListener("auxclick", event => {
	if (event.button !== 1) {
		return;
	}

	refreshUsage();
});

$titleRefresh.addEventListener("click", () => {
	refreshTitle();
});

$messages.addEventListener("scroll", () => {
	const scrollTop = $messages.scrollTop,
		movedUp = scrollTop < lastMessagesScrollTop,
		movedDown = scrollTop > lastMessagesScrollTop;

	lastMessagesScrollTop = scrollTop;

	if (isManualScrolling && movedUp) {
		suspendAutoScrolling();
	}

	if (autoScrollingPaused && movedDown && distanceFromBottom() <= autoScrollResumeDistance) {
		queueAutoScrollResume();
	}

	updateScrollButton();
});

$messages.addEventListener("wheel", event => {
	if (event.ctrlKey) {
		return;
	}

	if (event.deltaY < 0 && $messages.scrollTop > 0) {
		suspendAutoScrolling();
	}
});

$messages.addEventListener("touchstart", event => {
	lastTouchY = event.touches[0]?.clientY ?? null;
}, { passive: true });

$messages.addEventListener("touchmove", event => {
	const touchY = event.touches[0]?.clientY;

	if (touchY == null) {
		return;
	}

	if (lastTouchY != null && touchY > lastTouchY && $messages.scrollTop > 0) {
		suspendAutoScrolling();
	}

	lastTouchY = touchY;
}, { passive: true });

$messages.addEventListener("touchend", () => {
	lastTouchY = null;
}, { passive: true });

$messages.addEventListener("touchcancel", () => {
	lastTouchY = null;
}, { passive: true });

$messages.addEventListener("pointerdown", event => {
	const bounds = $messages.getBoundingClientRect(),
		scrollbarWidth = Math.max($messages.offsetWidth - $messages.clientWidth, 12);

	if (event.pointerType !== "mouse" || event.clientX >= bounds.right - scrollbarWidth) {
		isManualScrolling = true;
	}
});

$bottom.addEventListener("click", () => {
	goToBottom();
});

$top.addEventListener("click", () => {
	suspendAutoScrolling();

	$messages.scroll({
		top: 0,
		behavior: "smooth",
	});
});

$resizeBar.addEventListener("mousedown", event => {
	if (event.button === 1) {
		$chat.style.height = "";

		store("resized", false);

		scroll();

		return;
	}

	if (event.button !== 0) {
		return;
	}

	isResizing = true;

	document.body.classList.add("resizing");
});

$role.addEventListener("change", () => {
	store("role", $role.value);
});

$proxy.addEventListener("change", () => {
	$proxy.parentNode.classList.toggle("active", !!$proxy.value);

	store("proxy", $proxy.value);
});

function providerSortValue(provider, sorting) {
	let value;

	switch (sorting) {
		case "price":
			// Compare the combined price of input and output tokens per million.
			value = Number.isFinite(provider.input) && Number.isFinite(provider.output) ? provider.input + provider.output : NaN;

			break;
		case "throughput":
			value = provider.throughput;

			break;
		case "latency":
			value = provider.latency;

			break;
		default:
			return 0;
	}

	if (!Number.isFinite(value) || value < 0) {
		return Infinity;
	}

	return sorting === "throughput" ? -value : value;
}

function updateProviderSorting() {
	if (!providerDropdown || !modelProviders.length) {
		return;
	}

	const sorting = $providerSorting.value,
		providers = modelProviders.toSorted((left, right) => providerSortValue(left, sorting) - providerSortValue(right, sorting));

	providerDropdown.setOrder(["", ...providers.map(provider => provider.slug)]);
}

function buildProviderOption(el, provider) {
	el.value = provider.slug;
	el.textContent = provider.name;

	if (provider.icon) {
		el.dataset.icon = provider.icon;
	}

	const quantization = typeof provider.quantization === "string" && provider.quantization.toLowerCase() !== "unknown" ? provider.quantization.toUpperCase() : "",
		throughput = Number.isFinite(provider.throughput) ? formatNumber(provider.throughput) : "",
		uptime = Number.isFinite(provider.uptime) ? formatNumber(Math.round(provider.uptime * 100) / 100) : "",
		uptimePeriod = typeof provider.uptime_period === "string" ? provider.uptime_period : "30m";

	const subtitleParts = [`${formatMoney(provider.input)} In · ${formatMoney(provider.output)} Out`];

	if (provider.discount) {
		subtitleParts[0] += ` (-${Math.round(provider.discount * 100)}%)`;
	}

	if (quantization) {
		el.dataset.badge = quantization;
		el.dataset.badgeTitle = `Quantization: ${quantization}`;
	}

	if (throughput) {
		subtitleParts.push(`${throughput} tok/s`);
	}

	if (uptime) {
		el.dataset.meter = provider.uptime;
		el.dataset.meterTitle = `Uptime (${uptimePeriod}): ${uptime}%`;
	}

	el.dataset.subtitle = subtitleParts.join(" · ");

	const tags = [];

	if (provider.retains) {
		tags.push("retains");
	}

	if (provider.training) {
		tags.push("training");
	}

	if (tags.length) {
		el.dataset.tags = tags.join(",");
	}

	const separator = "─".repeat(24),
		lines = [
			provider.name,
			separator,
			`Pricing/1M: ${formatMoney(provider.input)} In | ${formatMoney(provider.output)} Out ${provider.discount ? `(${Math.round(provider.discount * 100)}% off)` : ""}`,
			...pricingOverrideDetails(provider),
		];

	const cachePricing = [
		provider.cache_read ? `${formatMoney(provider.cache_read)} Read` : "",
		provider.cache_write ? `${formatMoney(provider.cache_write)} Write` : "",
		provider.cache_write_1h ? `${formatMoney(provider.cache_write_1h)} Write (1h)` : "",
	].filter(Boolean);

	if (cachePricing.length) {
		lines.push(`Cache/1M: ${cachePricing.join(" | ")}`);
	}

	if (quantization) {
		lines.push(`Quantization: ${quantization}`);
	}

	if (throughput) {
		lines.push(`Throughput (30m): ${throughput} tok/s`);
	}

	if (uptime) {
		lines.push(`Uptime (${uptimePeriod}): ${uptime}%`);
	}

	lines.push(separator);

	if (provider.retains) {
		lines.push(provider.retention_days ? `- Retains prompts for ${provider.retention_days} days` : "- Retains prompts");
	} else {
		lines.push("- Does not retain prompts")
	}

	if (provider.training) {
		lines.push("- Trains on prompts");
	} else {
		lines.push("- Does not train on prompts")
	}

	el.title = lines.join("\n");
}

async function loadModelProviders() {
	const model = models[$model.value],
		request = ++modelProvidersRequest;

	modelProviders.length = 0;

	$provider.parentNode.classList.add("none");

	if (!model) {
		return;
	}

	const metadataRequest = model.hf_slug ? json(`/-/model-metadata?model=${encodeURIComponent(model.slug)}`) : Promise.resolve(null);

	let providers = await json(`/-/providers?model=${encodeURIComponent(model.slug)}`);

	if (!Array.isArray(providers)) {
		providers = [];
	}

	if (request !== modelProvidersRequest || models[$model.value] !== model) {
		return;
	}

	modelProviders.splice(0, modelProviders.length, ...providers);

	const previous = $provider.nextElementSibling;

	if (previous && previous.classList.contains("dropdown")) {
		previous.remove();
	}

	$provider.style.display = "";

	$provider.replaceChildren();

	const auto = document.createElement("option");

	auto.value = "";
	auto.textContent = "Auto";
	auto.dataset.icon = "/auto.svg";
	auto.dataset.subtitle = "Default provider routing";

	$provider.appendChild(auto);

	fillSelect($provider, providers, buildProviderOption, true);

	const pin = load("provider-pin", "");

	$provider.value = providers.some(provider => provider.slug === pin) ? pin : "";

	$provider.parentNode.classList.toggle("none", !providers.length);

	providerDropdown = dropdown($provider);

	updateProviderSorting();

	providerDropdown.setNote(`Native quantization: ${model.hf_slug ? "loading…" : "unknown"}`);

	updateChatTokens();

	const metadata = await metadataRequest;

	if (request !== modelProvidersRequest || models[$model.value] !== model) {
		return;
	}

	const quantization = metadata?.native_quantization || "unknown",
		source = metadata?.hf_slug ? `Hugging Face: ${metadata.hf_slug}\n` : "";

	providerDropdown.setNote(`Native quantization: ${quantization}`, `${source}Published model weight format; compare with each provider's quantization badge.`);
}

$model.addEventListener("change", () => {
	const model = $model.value,
		data = model ? models[model] : null,
		tags = data?.tags || [];

	store("model", model);

	loadModelProviders();

	if (data?.reasoning) {
		$reasoningEffort.parentNode.classList.remove("none");

		reasoningDropdown.setAvailable(data.reasoning_levels);
	} else {
		$reasoningEffort.parentNode.classList.add("none");
	}

	if (tags.includes("image_gen")) {
		$imageResolution.parentNode.classList.remove("none");
		$imageAspect.parentNode.classList.remove("none");
	} else {
		$imageResolution.parentNode.classList.add("none");
		$imageAspect.parentNode.classList.add("none");
	}

	if (tags.includes("vision")) {
		$imageResize.parentNode.classList.remove("none");
	} else {
		$imageResize.parentNode.classList.add("none");
	}

	$messages.classList.toggle("vision", tags.includes("vision"));
	$messages.classList.toggle("audio-input", Boolean(data?.input_audio));
	$messages.classList.toggle("video-input", Boolean(data?.input_video));
	$messages.classList.toggle("youtube-input", Boolean(data?.input_video && data.slug.startsWith("google/")));

	const hasJson = tags.includes("json"),
		hasSearch = searchAvailable && tags.includes("tools");

	$json.classList.toggle("none", !hasJson);
	$search.classList.toggle("none", !hasSearch);

	$iterations.parentNode.classList.toggle("none", !hasSearch || !searchTool);

	updateChatTokens();
});

$prompt.addEventListener("change", () => {
	store("prompt", $prompt.value);
});

$temperature.addEventListener("input", () => {
	const value = $temperature.value,
		temperature = parseFloat(value);

	store("temperature", value);

	$temperature.classList.toggle("invalid", Number.isNaN(temperature) || temperature < 0 || temperature > 2);
});

$iterations.addEventListener("input", () => {
	const value = $iterations.value,
		iterations = parseFloat(value);

	store("iterations", value);

	$iterations.classList.toggle("invalid", Number.isNaN(iterations) || iterations < 1 || iterations > 50);
});

$uiTheme.addEventListener("change", () => {
	savePreference("theme", $uiTheme.value);
});

$provider.addEventListener("change", () => {
	store("provider-pin", $provider.value);

	updateChatTokens();
});

$providerSorting.addEventListener("change", () => {
	savePreference("provider_sorting", $providerSorting.value);
});

$modelBenchmark.addEventListener("change", () => {
	savePreference("model_benchmark", $modelBenchmark.value);
});

$imageResolution.addEventListener("change", () => {
	store("image-resolution", $imageResolution.value);
});

$maxImages.addEventListener("input", () => {
	const maxImages = $maxImages.valueAsNumber,
		valid = Number.isSafeInteger(maxImages) && maxImages >= 0;

	$maxImages.classList.toggle("invalid", !valid);

	if (valid) {
		savePreference("max_images", maxImages);
	}
});

function updateAllImageSizes() {
	const maxSize = parseInt($imageResize.value, 10);

	document.querySelectorAll(".image-wrapper img.loaded").forEach(img => {
		const container = img.closest(".image-wrapper"),
			infoBox = container?.querySelector(".image-info");

		if (!infoBox) {
			return;
		}

		const w = img.naturalWidth,
			h = img.naturalHeight;

		let scale = 1;

		if (maxSize > 0 && (w > maxSize || h > maxSize)) {
			scale = maxSize / Math.max(w, h);
		}

		if (scale < 1) {
			const rw = Math.round(w * scale),
				rh = Math.round(h * scale);

			infoBox.textContent = `${rw}×${rh} (${w}×${h})`;
		} else {
			infoBox.textContent = `${w}×${h}`;
		}
	});
}

$imageResize.addEventListener("change", () => {
	savePreference("image_resize", $imageResize.value);
});

$imageAspect.addEventListener("change", () => {
	store("image-aspect", $imageAspect.value);
});

$reasoningEffort.addEventListener("change", () => {
	const effort = $reasoningEffort.value;

	store("reasoning-effort", effort);
});

$files.addEventListener("click", () => {
	allowFiles = !allowFiles;

	store("allow-files", allowFiles);

	$files.classList.toggle("on", allowFiles);

	$files.title = `Turn ${allowFiles ? "off" : "on"} text file output`;

	updateChatTokens();
});

$json.addEventListener("click", () => {
	jsonMode = !jsonMode;

	store("json", jsonMode);

	$json.classList.toggle("on", jsonMode);

	$json.title = `Turn ${jsonMode ? "off" : "on"} structured json output`;

	updateChatTokens();
});

$search.addEventListener("click", () => {
	searchTool = !searchTool;

	store("search", searchTool);

	$search.classList.toggle("on", searchTool);

	$search.title = `Turn ${searchTool ? "off" : "on"} search tools (search_web and fetch_contents)`;

	$iterations.parentNode.classList.toggle("none", !searchTool);

	updateChatTokens();
});

$bare.addEventListener("click", () => {
	bareMode = !bareMode;

	store("bare", bareMode);

	$bare.classList.toggle("on", bareMode);

	$bare.title = `Turn ${bareMode ? "off" : "on"} bare-bones mode (no dynamic system prompts)`;

	const model = $model.value,
		data = model ? models[model] : null,
		tags = data?.tags || [],
		hasSearch = searchAvailable && tags.includes("tools");

	updateChatTokens();
});

$offline.addEventListener("click", () => {
	offlineMode = !offlineMode;

	store("offline", offlineMode);

	$offline.classList.toggle("on", offlineMode);

	$offline.title = `Turn ${offlineMode ? "off" : "on"} offline simulation (tool calls will be unavailable)`;
});

$compression.addEventListener("click", () => {
	compressionMode = !compressionMode;

	store("compression", compressionMode);

	$compression.classList.toggle("on", compressionMode);

	$compression.title = `Turn ${compressionMode ? "off" : "on"} context compression (omit tool call results before the last user message)`;

	updateChatTokens();
});

let tokenUpdateTimeout;

$message.addEventListener("input", () => {
	store("message", $message.value);

	clearTimeout(tokenUpdateTimeout);
	tokenUpdateTimeout = setTimeout(updateChatTokens, 500);
});

$message.addEventListener("paste", async event => {
	const items = event.clipboardData?.items;

	if (!items) {
		return;
	}

	for (const item of items) {
		if (item.type.startsWith("image/")) {
			event.preventDefault();

			const file = item.getAsFile(),
				dataUrl = await readFileAsDataUrl(file);

			await insertImageIntoTextarea(dataUrl, $message);
		}
	}
});

$upload.addEventListener("click", event => {
	if (event.shiftKey) {
		uploadImageInline();
	} else {
		uploadToMessage($upload, false);
	}
});

$add.addEventListener("click", () => {
	pushMessage();
});

$clear.addEventListener("click", async () => {
	const confirmed = await confirmDialog("This will permanently delete every message in the current chat.", {
		title: "Clear chat",
		confirmLabel: "Delete all",
		destructive: true,
	});

	if (!confirmed) {
		return;
	}

	clearMessages();
	resetSessionID();

	chatTitle = false;
	chatFilename = false;

	updateTitle();
});

$sidebarTrigger.addEventListener("click", toggleSidebar);

$saveCurrentChat.addEventListener("click", async () => {
	const name = await promptDialog("Enter a name for this chat.", chatTitle || "New Chat", {
		title: "Save chat",
		confirmLabel: "Save",
	});

	if (name !== null) {
		await saveChatToStorage(name);
	}
});

$exportFormat?.addEventListener("change", () => {
	exportFormat = $exportFormat.value;

	store("export-format", exportFormat);

	updateExportRolesState();
});

$exportRoles?.addEventListener("change", () => {
	exportRoles = Array.from($exportRoles.selectedOptions).map(option => option.value);

	exportRolesDropdown?.setValues(exportRoles, false);

	store("export-roles", exportRoles);
});

$export?.addEventListener("click", async () => {
	const name = chatTitleEnabled && chatFilename ? chatFilename : "chat";

	try {
		if (exportFormat === "openrouter") {
			const request = await fetchOpenRouterRequest();

			download(`${name}.openrouter.json`, "application/json", JSON.stringify(request, null, 4));

			return;
		}

		if (exportFormat === "markdown") {
			const markdown = buildMarkdownExport(exportRoles);

			download(`${name}.md`, "text/markdown", markdown);

			return;
		}

		if (exportFormat === "html") {
			const html = buildHtmlExport(exportRoles);

			download(`${name}.html`, "text/html", html);

			return;
		}

		download(`${name}.json`, "application/json", JSON.stringify(getChatData(false)));
	} catch (err) {
		console.error(err);

		notify(err, "error");
	}
});

$import?.addEventListener("click", async () => {
	if (!modelList.length) {
		return;
	}

	const file = await selectFile(
		"application/json",
		false,
		selected => {
			selected.content = normalizeImport(JSON.parse(selected.content));
		},
		msg => notify(msg, "error")
	),
		data = file?.content;

	if (!data) {
		return;
	}

	clearMessages();

	await Promise.all([
		store("title", data.title),
		store("session-id", data.session_id),
		store("message", data.message),
		store("attachments", data.attachments),
		store("role", data.role),
		store("model", data.model),
		store("provider", data.provider),
		store("prompt", data.prompt),
		store("temperature", data.temperature),
		store("iterations", data.iterations),
		store("image-resolution", data.image?.resolution),
		store("image-resize", data.image?.resize),
		store("max-images", data.image?.maxImages),
		store("image-aspect", data.image?.aspect),
		store("reasoning-effort", data.reasoning),
		store("time-override", data.time || ""),
		store("json", data.json),
		store("search", data.search),
		store("bare", data.bare),
		store("offline", data.offline),
		store("compression", data.compression),
		store("messages", data.messages),
	]);

	restore();

	closeSidebar();
});

$scrolling.addEventListener("click", () => {
	if (autoScrollingPaused) {
		goToBottom();

		return;
	}

	setAutoScrolling(!autoScrolling);
});

$send.addEventListener("click", () => {
	generate(true);
});

$login.addEventListener("click", async () => {
	$authentication.classList.remove("errored");
	$authentication.classList.add("loading");

	try {
		await login();

		$authentication.classList.remove("open");
	} catch (err) {
		console.error(err);

		$authError.textContent = `Error: ${err.message}`;

		$authentication.classList.add("errored");

		$password.value = "";
	}

	$authentication.classList.remove("loading");
});

$username.addEventListener("input", () => {
	$authentication.classList.remove("errored");
});

$password.addEventListener("input", () => {
	$authentication.classList.remove("errored");
});

$sEnabled.addEventListener("change", () => {
	settings.enabled = $sEnabled.checked;
	$modalSEnabled.checked = settings.enabled;

	store("s-enabled", settings.enabled);

	updatePersonalizationVisualState();
});

$modalSEnabled.addEventListener("change", () => {
	settings.enabled = $modalSEnabled.checked;
	$sEnabled.checked = settings.enabled;

	store("s-enabled", settings.enabled);

	updatePersonalizationVisualState();
});

$openSettings.addEventListener("click", () => {
	$settingsModal.classList.add("open");
});

$costWarningSettings.addEventListener("click", () => {
	$settingsModal.classList.add("open");
	$costLimit.focus();
	$costLimit.select();
});

$costLimit.addEventListener("input", () => {
	const valid = Number.isFinite($costLimit.valueAsNumber) && $costLimit.valueAsNumber > 0;

	$costLimit.classList.toggle("invalid", !valid);
	$costLimit.setAttribute("aria-invalid", !valid);
});

$costLimit.addEventListener("change", () => {
	const limit = $costLimit.valueAsNumber;

	if (Number.isFinite(limit) && limit > 0) {
		savePreference("cost_limit", limit);
	}
});

for (const element of [$chat, $messages, $sName, $sPrompt, $sEnabled, $modalSEnabled]) {
	element.addEventListener("input", resetCostPause);
	element.addEventListener("change", resetCostPause);
}

for (const element of [$compression, $bare, $search, $files, $json]) {
	element.addEventListener("click", resetCostPause);
}

$settingsClose.addEventListener("click", () => {
	$settingsModal.classList.remove("open");
});

$settingsModal.querySelector(".background").addEventListener("click", () => {
	$settingsModal.classList.remove("open");
});

$sName.addEventListener("change", () => {
	settings.name = $sName.value.trim();

	store("s-name", settings.name);
});

$sPrompt.addEventListener("change", () => {
	settings.prompt = $sPrompt.value.trim();

	store("s-prompt", settings.prompt);
});

for (const input of [$retryMaxRetries, $retryInitialDelay, $retryMaxDelay]) {
	input.addEventListener("input", () => {
		const retry = readRetrySettings();

		if (retry) {
			const stored = load("retry-settings", {});

			for (const [name, preference] of Object.entries(preferenceControls)) {
				if (preference.field && stored[preference.field] !== retry[preference.field]) {
					savePreference(name, retry[preference.field]);
				}
			}
		}
	});
}

let timeTimeout;

function updateTimeOverride() {
	const value = $timeOverride.value.trim(),
		parent = $timeOverride.parentElement;

	try {
		timeOverride = parseDateTime(value);

		$timeOverride.classList.remove("invalid");

		if (Number.isInteger(timeOverride)) {
			parent.title = new Date(timeOverride * 1000).toLocaleString();

			timeTimeout = setTimeout(updateTimeOverride, 1000);
		} else {
			parent.title = `Override date/time (e.g. "02/14/2026 01:45 AM", "03:42 PM", "in 2 hours", etc.)`;
		}
	} catch (err) {
		timeOverride = false;

		$timeOverride.classList.add("invalid");

		parent.title = err.message;
	}

	return value;
}

$timeOverride.addEventListener("input", () => {
	clearTimeout(timeTimeout);

	store("time-override", updateTimeOverride());
});

$message.addEventListener("keydown", event => {
	if (event.shiftKey) {
		return;
	}

	if (event.ctrlKey && event.key === "Enter") {
		$send.click();
	}
});

addEventListener("mousemove", event => {
	if (!isResizing) {
		return;
	}

	const total = window.innerHeight,
		height = clamp(window.innerHeight - event.clientY + (attachments.length ? 50 : 0), 200, total - 240);

	$chat.style.height = `${height}px`;

	store("resized", height);

	scroll();
});

addEventListener("mouseup", () => {
	isResizing = false;

	document.body.classList.remove("resizing");
});

addEventListener("pointerup", () => {
	finishManualScrolling();
});

addEventListener("pointercancel", () => {
	finishManualScrolling();
});

addEventListener("keydown", event => {
	if (event.key === "Escape") {
		if ($sidebar.classList.contains("open")) {
			closeSidebar();
			return;
		}
	}

	if (["TEXTAREA", "INPUT", "SELECT"].includes(document.activeElement?.tagName)) {
		return;
	}

	let delta;

	switch (event.key) {
		case "PageUp":
		case "ArrowUp":
			delta = event.key === "PageUp" ? -$messages.clientHeight : -120;

			break;
		case "PageDown":
		case "ArrowDown":
			delta = event.key === "PageDown" ? $messages.clientHeight : 120;

			break;
		case "Home":
			delta = -$messages.scrollTop;

			break;
		case "End":
			event.preventDefault();

			goToBottom();

			return;
	}

	if (delta) {
		event.preventDefault();

		if (delta < 0) {
			suspendAutoScrolling();
		}

		$messages.scrollBy({
			top: delta,
			behavior: "smooth",
		});
	}
});

addEventListener("resize", () => {
	updateScrollButton();
});

document.body.classList.toggle("christmas", new Date().getMonth() === 11);

dropdown($uiTheme).on("option:hover", option => {
	applyTheme(option || $uiTheme.value);
});

dropdown($role);
dropdown($providerSorting);
dropdown($modelBenchmark);
dropdown($imageResolution);
dropdown($imageResize);
dropdown($imageAspect);
dropdown($exportFormat);
exportRolesDropdown = dropdown($exportRoles);

setupSettingsIndicators();

loadData().then(() => {
	const resume = takeStream();

	restore(resume);

	if (resume) {
		runGeneration(resume.base, resume);
	}

	document.body.classList.remove("loading");

	document.body.classList.add("ready");
});
