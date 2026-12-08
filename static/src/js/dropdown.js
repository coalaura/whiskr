import { make } from "./lib.js";

class Dropdown {
	#_select;
	#_dropdown;
	#_options;
	#_selected;
	#_search;
	#_tooltip;
	#_note;
	#_tagFilters = [];

	#all = {
		label: false,
		count: false,
		container: false,
	};
	#favorites = {
		label: false,
		count: false,
		container: false,
	};
	#tabData = {};

	#maxTags = false;
	#search = false;
	#multiple = false;
	#selected = false;
	#selectedValues = new Set();
	#options = [];
	#tabs = [];
	#availableTags = [];
	#includeTagFilters = new Set();
	#excludeTagFilters = new Set();

	#activeTab = "all";
	#tabScroll = {};

	#favoriteOrder = [];
	#favoritesEnabled = false;

	#events = {};

	#dragState = {
		draggedOption: false,
		dropIndicator: false,
		container: false,
	};

	constructor(el, maxTags = false, favorites = false, tabs = []) {
		this.#_select = el;

		this.#maxTags = maxTags;
		this.#search = "searchable" in el.dataset;
		this.#multiple = !!el.multiple || "multiple" in el.dataset;
		this.#tabs = Array.isArray(tabs) ? tabs : [];

		this.#favoritesEnabled = Array.isArray(favorites);
		this.#favoriteOrder = Array.isArray(favorites) ? [...favorites] : [];

		const allowedTabs = this.#tabs.length ? new Set(this.#tabs) : null;

		this.#_select.querySelectorAll("option").forEach(option => {
			const classes = option.dataset.classes?.trim(),
				tags = option.dataset.tags?.trim(),
				badge = option.dataset.badge?.trim(),
				badgeTitle = option.dataset.badgeTitle?.trim(),
				meter = Number.parseFloat(option.dataset.meter),
				meterTitle = option.dataset.meterTitle?.trim(),
				isFavorite = !!option.dataset.favorite,
				isDisabled = !!option.dataset.disabled,
				isNew = !!option.dataset.new,
				inAllData = option.dataset.all?.trim().toLowerCase(),
				tabData = option.dataset.tabs?.trim(),
				subtitle = option.dataset.subtitle?.trim(),
				includeInAll = !["0", "false", "no"].includes(inAllData || "");

			const optionTabs = tabData
				? tabData
						.split(",")
						.map(tab => tab.trim())
						.filter(Boolean)
						.filter(tab => !allowedTabs || allowedTabs.has(tab))
				: [];

			this.#options.push({
				value: option.value,
				label: option.textContent,

				title: option.title || "",
				classes: classes ? classes.split(",") : [],
				icon: option.dataset.icon,
				tags: tags ? tags.split(",") : [],
				badge: badge || "",
				badgeTitle: badgeTitle || "",
				meter: Number.isFinite(meter) ? Math.min(Math.max(meter, 0), 100) : false,
				meterTitle: meterTitle || "",
				favorite: isFavorite,
				disabled: isDisabled,
				new: isNew,
				all: includeInAll,
				tabs: optionTabs,
				subtitle: subtitle || "",

				search: searchable(option.textContent),
			});
		});

		this.#build();

		if (this.#options.length) {
			if (this.#multiple) {
				const values = Array.from(this.#_select.options)
					.filter(option => option.selected)
					.map(option => option.value);

				this.setValues(values, false);
			} else {
				this.#set(this.#_select.value || this.#options[0].value);
			}
		}
	}

	#build() {
		// prepare and hide original select
		this.#_select.style.display = "none";

		const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");

		Object.defineProperty(this.#_select, "value", {
			configurable: true,
			get: () => {
				return descriptor.get.call(this.#_select);
			},
			set: value => {
				descriptor.set.call(this.#_select, value);

				this.#set(value);
			},
		});

		// dropdown
		this.#_dropdown = make("div", "dropdown", "open", this.#favoritesEnabled || this.#tabs.length ? "has-tabs" : "no-tabs");

		if (this.#options.length >= 15) {
			this.#_dropdown.classList.add("height-high");
		} else if (this.#options.length >= 12) {
			this.#_dropdown.classList.add("height-medium");
		} else if (this.#options.length >= 9) {
			this.#_dropdown.classList.add("height-low");
		}

		// tooltip
		this.#_tooltip = make("div", "dropdown-tooltip");

		this.#_tooltip.setAttribute("role", "tooltip");

		this.#_dropdown.appendChild(this.#_tooltip);

		// selected item
		this.#_selected = make("div", "selected");

		this.#_selected.addEventListener("click", event => {
			event.stopPropagation();

			this.#toggleDropdownOpen();
		});

		this.#_dropdown.addEventListener("click", event => {
			if (event.target !== this.#_dropdown) {
				return;
			}

			this.#toggleDropdownOpen();
		});

		this.#_dropdown.appendChild(this.#_selected);

		// content
		const _content = make("div", "cont");

		this.#_dropdown.appendChild(_content);

		this.#_note = make("div", "note");

		this.#_note.hidden = true;
		this.#_note.setAttribute("aria-live", "polite");

		_content.appendChild(this.#_note);

		// tabs wrapper
		const _tabs = make("div", "tabs");

		_content.appendChild(_tabs);

		// option wrapper
		this.#_options = make("div", "opts");

		_content.appendChild(this.#_options);

		// default tab
		this.#all.label = make("div", "tab-title", "active");

		this.#all.label.textContent = "All";

		_tabs.appendChild(this.#all.label);

		this.#all.count = make("sup", "count");

		this.#all.count.textContent = this.#options.filter(option => option.all).length;

		this.#all.label.appendChild(this.#all.count);

		this.#all.label.addEventListener("click", () => {
			if (!this.#favoritesEnabled) {
				return;
			}

			this.switchTab("all");
		});

		this.#all.container = make("div", "tab", "active");

		this.#_options.appendChild(this.#all.container);

		// custom tabs
		for (const tab of this.#tabs) {
			const label = make("div", "tab-title");

			label.textContent = tab
				.split("_")
				.map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
				.join(" ");

			_tabs.appendChild(label);

			const count = make("sup", "count");

			count.textContent = this.#options.filter(opt => opt.tabs.includes(tab)).length;

			label.appendChild(count);

			label.addEventListener("click", () => {
				this.switchTab(tab);
			});

			const container = make("div", "tab");

			this.#_options.appendChild(container);

			this.#tabData[tab] = {
				label: label,
				count: count,
				container: container,
			};
		}

		// favorites tab
		if (this.#favoritesEnabled) {
			this.#favorites.label = make("div", "tab-title");

			this.#favorites.label.textContent = "Favorites";

			_tabs.appendChild(this.#favorites.label);

			this.#favorites.count = make("sup", "count");

			this.#favorites.count.textContent = "0";

			this.#favorites.label.appendChild(this.#favorites.count);

			this.#favorites.label.addEventListener("click", () => {
				this.switchTab("favorites");
			});

			this.#favorites.container = make("div", "tab");

			this.#favorites.container.classList.add("favorites-container");

			this.#_options.appendChild(this.#favorites.container);

			this.#setupFavoritesDragAndDrop();
		}

		// spacer
		const spacer = make("div", "spacer");

		this.#_options.appendChild(spacer);

		// options
		for (const option of this.#options) {
			// option wrapper
			const _opt = make("div", "opt");

			_opt.classList.add(...option.classes);

			if (option.disabled) {
				_opt.classList.add("disabled");
			}

			_opt.addEventListener("click", () => {
				if (option.disabled) {
					return;
				}

				if (this.#multiple) {
					this.#toggle(option.value);

					return;
				}

				this.#_select.value = option.value;
				this.#_select.dispatchEvent(new Event("change"));

				this.#_dropdown.classList.remove("open");
			});

			// option label
			const _label = make("div", "label");

			_opt.appendChild(_label);

			// icon (optional)
			if (option.icon) {
				const _icon = make("div", "icon");

				_icon.style.setProperty("background-image", `url(${option.icon})`);

				_label.appendChild(_icon);
			}

			const _textWrapper = make("div", "text-wrapper");

			_label.appendChild(_textWrapper);

			const _span = make("span");

			_span.textContent = option.label;

			_textWrapper.appendChild(_span);

			const parsedSubtitle = this.#parseSubtitle(option.subtitle);

			this.#setSubtitleContent(_textWrapper, parsedSubtitle);
			this.#setBenchmarkRankClasses(_opt, parsedSubtitle.rank);

			// new tag
			if (option.new) {
				const _new = make("sup", "new");

				_new.textContent = "new";
				_new.title = "Less than 2 weeks old";

				_span.appendChild(_new);
			}

			// right-side metadata (optional)
			if (option.badge || option.tags.length) {
				const _meta = make("div", "meta");

				if (option.badge) {
					const _badge = make("div", "badge");

					_badge.textContent = option.badge;
					_badge.title = option.badgeTitle;

					_meta.appendChild(_badge);
				}

				if (option.tags.length) {
					const _tags = make("div", "tags");

					_tags.title = `${this.#maxTags ? `${option.tags.length}/${this.#maxTags}: ` : ""}${option.tags.join(", ")}`;

					if (this.#maxTags && option.tags.length >= this.#maxTags) {
						const _all = make("div", "tag", "all");

						_tags.appendChild(_all);
					} else {
						for (const tag of option.tags) {
							const _tag = make("div", "tag", tag);

							_tags.appendChild(_tag);
						}
					}

					_meta.appendChild(_tags);
				}

				_opt.appendChild(_meta);
			}

			if (option.meter !== false) {
				const _meter = make("div", "meter");

				const colors = ["var(--c-red)", "var(--c-orange)", "var(--c-yellow)", "var(--c-green)"],
					position = Math.max(0, Math.min(1, (option.meter - 80) / 20)) * (colors.length - 1),
					segment = Math.min(Math.floor(position), colors.length - 2),
					mix = (position - segment) * 100;

				_meter.style.setProperty("--value", `${option.meter}%`);
				_meter.style.setProperty("--meter-color", `color-mix(in oklab, ${colors[segment]}, ${colors[segment + 1]} ${mix}%)`);
				_meter.title = option.meterTitle;

				_opt.appendChild(_meter);
			}

			// add to options (all)
			if (option.all) {
				this.#all.container.appendChild(_opt);
			}

			option.el = _opt;
			option.clones = {};

			// add to custom tabs
			for (const tab of option.tabs) {
				const tabMeta = this.#tabData[tab];

				if (!tabMeta) {
					continue;
				}

				const clone = option.el.cloneNode(true);

				tabMeta.container.appendChild(clone);

				clone.addEventListener("click", () => {
					if (option.disabled) {
						return;
					}

					if (this.#multiple) {
						this.#toggle(option.value);

						return;
					}

					this.#_select.value = option.value;
					this.#_select.dispatchEvent(new Event("change"));

					this.#_dropdown.classList.remove("open");
				});

				clone.addEventListener("auxclick", event => {
					if (event.button !== 1) {
						return;
					}

					this.#makeFavorite(option);
				});

				option.clones[tab] = clone;
			}

			// handle favorite
			if (this.#favoritesEnabled) {
				if (this.#favoriteOrder.includes(option.value)) {
					option.favorite = true;
				}

				_opt.addEventListener("mousedown", event => {
					if (event.button === 1) {
						event.preventDefault();
					}
				});

				_opt.addEventListener("auxclick", event => {
					if (event.button !== 1) {
						return;
					}

					event.preventDefault();

					this.#makeFavorite(option);
				});
			}
		}

		// collect unique tags
		this.#collectTags();

		// render favorites in order
		if (this.#favoritesEnabled) {
			for (const favId of this.#favoriteOrder) {
				const option = this.#options.find(opt => opt.value === favId);

				if (option?.favorite) {
					this.#createFavoriteClone(option, true);
				}
			}

			this.#updateFavoritesCount();
		}

		// live search (if enabled)
		if (this.#search) {
			const searchWrapper = make("div", "search-wrapper");

			this.#_search = make("input", "search");

			this.#_search.type = "text";
			this.#_search.placeholder = "Search...";

			this.#_search.addEventListener("input", () => {
				this.#filter();
			});

			this.#_search.addEventListener("keydown", event => {
				if (event.key !== "Escape") {
					return;
				}

				this.#clearFilters();

				this.#_dropdown.classList.remove("open");
			});

			this.#_search.addEventListener("auxclick", event => {
				if (event.button !== 1) {
					return;
				}

				this.#clearFilters();
			});

			searchWrapper.appendChild(this.#_search);

			// tag filter
			if (this.#availableTags.length > 0) {
				const _tagFilter = make("div", "tag-filter", "tags");

				for (const tag of this.#availableTags) {
					const tagBtn = make("div", "tag", tag);

					tagBtn.title = `Click to show only "${tag}" - Right-click to exclude`;
					tagBtn.dataset.tag = tag;

					tagBtn.addEventListener("click", () => {
						if (this.#includeTagFilters.has(tag)) {
							this.#includeTagFilters.delete(tag);

							tagBtn.classList.remove("active");
						} else {
							this.#excludeTagFilters.delete(tag);
							this.#includeTagFilters.add(tag);

							tagBtn.classList.remove("inactive");
							tagBtn.classList.add("active");
						}

						this.#filter();
					});

					tagBtn.addEventListener("contextmenu", event => {
						event.preventDefault();

						if (this.#excludeTagFilters.has(tag)) {
							this.#excludeTagFilters.delete(tag);

							tagBtn.classList.remove("inactive");
						} else {
							this.#includeTagFilters.delete(tag);
							this.#excludeTagFilters.add(tag);

							tagBtn.classList.remove("active");
							tagBtn.classList.add("inactive");
						}

						this.#filter();
					});

					this.#_tagFilters.push(tagBtn);

					_tagFilter.appendChild(tagBtn);
				}

				searchWrapper.appendChild(_tagFilter);
			}

			_content.appendChild(searchWrapper);
		}

		// add to dom
		this.#_select.after(this.#_dropdown);

		// ensure width does not change on filter
		if (this.#_search) {
			const width = _content.getBoundingClientRect().width;

			if (width > 0) {
				_content.style.width = `${width}px`;
			}
		}

		this.#_dropdown.classList.remove("open");

		this.#render();

		for (const option of this.#options) {
			const els = [option.el];

			for (const tab in option.clones) {
				els.push(option.clones[tab]);
			}

			if (option.favoriteClone) {
				els.push(option.favoriteClone);
			}

			els.forEach(el => {
				el.addEventListener("mouseenter", () => {
					this.#showTooltip(option.title, el);

					this.#trigger("option:hover", option.value);
				});

				el.addEventListener("mouseleave", () => {
					this.#hideTooltip();
				});
			});
		}

		this.#_options.addEventListener("mouseleave", () => {
			this.#hideTooltip();

			this.#trigger("option:hover", false);
		});

		this.#_options.addEventListener("scroll", () => {
			this.#hideTooltip();
		});
	}

	#toggleDropdownOpen() {
		const willOpen = !this.#_dropdown.classList.contains("open");

		this.#hideTooltip();

		this.#_dropdown.classList.toggle("open", willOpen);

		if (willOpen) {
			const content = this.#_dropdown.querySelector(".cont");

			content.style.maxHeight = "";

			const rect = this.#_dropdown.getBoundingClientRect(),
				height = content.getBoundingClientRect().height;

			let top = 0,
				bottom = window.innerHeight;

			for (let parent = this.#_dropdown.parentElement; parent; parent = parent.parentElement) {
				const overflow = getComputedStyle(parent).overflowY;

				if (overflow === "visible") {
					continue;
				}

				const bounds = parent.getBoundingClientRect(),
					innerTop = bounds.top + parent.clientTop;

				top = Math.max(top, innerTop);
				bottom = Math.min(bottom, innerTop + parent.clientHeight);
			}

			const spaceAbove = Math.max(0, rect.top - top - 4),
				spaceBelow = Math.max(0, bottom - rect.bottom - 4),
				openDown = spaceAbove < height && spaceBelow > spaceAbove;

			this.#_dropdown.classList.toggle("open-down", openDown);

			content.style.maxHeight = `${Math.min(height, openDown ? spaceBelow : spaceAbove)}px`;
		}

		let selection = false;

		if (this.#multiple) {
			selection = this.#options.find(option => this.#selectedValues.has(option.value));
		} else {
			selection = this.#options[this.#selected];
		}

		selection?.el?.scrollIntoView({
			behavior: "smooth",
			block: "nearest",
			inline: "nearest",
		});

		this.#_search?.focus();
	}

	#setupFavoritesDragAndDrop() {
		const container = this.#favorites.container;

		this.#dragState.container = container;

		// drop indicator
		this.#dragState.dropIndicator = document.createElement("div");

		this.#dragState.dropIndicator.className = "drop-indicator";

		container.addEventListener("dragover", event => {
			event.preventDefault();

			this.#handleDragOver(event.clientY);
		});

		document.addEventListener("dragover", this.#handleDocumentDragOver);

		container.addEventListener("drop", event => {
			event.preventDefault();

			this.#handleDrop();
		});

		container.addEventListener("dragleave", event => {
			if (!container.contains(event.relatedTarget)) {
				this.#dragState.dropIndicator.remove();
			}
		});
	}

	#handleDocumentDragOver = event => {
		if (!this.#dragState.draggedOption) {
			return;
		}

		const container = this.#dragState.container,
			rect = container.getBoundingClientRect();

		if (event.clientY < rect.top) {
			event.preventDefault();

			const firstOpt = container.querySelector(".opt");

			if (firstOpt) {
				container.insertBefore(this.#dragState.dropIndicator, firstOpt);
			} else {
				container.appendChild(this.#dragState.dropIndicator);
			}
		} else if (event.clientY > rect.bottom) {
			event.preventDefault();

			container.appendChild(this.#dragState.dropIndicator);
		}
	};

	#handleDragOver(clientY) {
		const container = this.#dragState.container,
			dropIndicator = this.#dragState.dropIndicator,
			afterElement = this.#getDragAfterElement(container, clientY);

		if (afterElement) {
			afterElement.before(dropIndicator);
		} else {
			container.appendChild(dropIndicator);
		}
	}

	#handleDrop() {
		const container = this.#dragState.container,
			dropIndicator = this.#dragState.dropIndicator,
			draggable = container.querySelector(".dragging");

		if (draggable && dropIndicator.parentNode) {
			dropIndicator.before(draggable);

			this.#updateFavoriteOrderFromDOM();
		}
	}

	#getDragAfterElement(container, y) {
		const draggableElements = [...container.querySelectorAll(".opt:not(.dragging)")];

		return draggableElements.reduce(
			(closest, child) => {
				const box = child.getBoundingClientRect(),
					offset = y - box.top - box.height / 2;

				if (offset < 0 && offset > closest.offset) {
					return {
						offset: offset,
						element: child,
					};
				}

				return closest;
			},
			{
				offset: Number.NEGATIVE_INFINITY,
			}
		).element;
	}

	#updateFavoriteOrderFromDOM() {
		const newOrder = [];

		this.#favorites.container.querySelectorAll(".opt").forEach(el => {
			for (const option of this.#options) {
				if (option.favoriteClone === el) {
					newOrder.push(option.value);

					break;
				}
			}
		});

		this.#favoriteOrder = newOrder;

		this.#trigger("favorite", this.#favoriteOrder);
	}

	#updateFavoritesCount() {
		if (this.#favorites.count) {
			this.#favorites.count.textContent = this.#favoriteOrder.length;
		}
	}

	#createFavoriteClone(option, silent = false) {
		if (option.favoriteClone) {
			option.favoriteClone.remove();
		}

		option.el.classList.add("favorite");

		for (const tab in option.clones) {
			option.clones[tab].classList.add("favorite");
		}

		option.favoriteClone = option.el.cloneNode(true);

		option.favoriteClone.setAttribute("draggable", "true");
		option.favoriteClone.classList.add("favorite-item");

		option.favoriteClone.addEventListener("dragstart", event => {
			event.dataTransfer.setData("text/plain", option.value);

			event.dataTransfer.effectAllowed = "move";

			option.favoriteClone.classList.add("dragging");

			this.#dragState.draggedOption = option;
		});

		option.favoriteClone.addEventListener("dragend", () => {
			option.favoriteClone.classList.remove("dragging");

			this.#dragState.draggedOption = false;

			const indicator = this.#dragState.dropIndicator;

			if (indicator?.parentNode) {
				indicator.remove();
			}
		});

		// click to select
		option.favoriteClone.addEventListener("click", () => {
			if (option.disabled) {
				return;
			}

			if (this.#multiple) {
				this.#toggle(option.value);

				return;
			}

			this.#_select.value = option.value;
			this.#_select.dispatchEvent(new Event("change"));

			this.#_dropdown.classList.remove("open");
		});

		// middle click to remove
		option.favoriteClone.addEventListener("auxclick", event => {
			if (event.button !== 1) {
				return;
			}

			this.#makeFavorite(option);
		});

		// hover listener
		option.favoriteClone.addEventListener("mouseenter", () => {
			this.#showTooltip(option.title, option.favoriteClone);

			this.#trigger("option:hover", option.value);
		});

		option.favoriteClone.addEventListener("mouseleave", () => {
			this.#hideTooltip();
		});

		// Insert in correct position based on order
		const currentIndex = this.#favoriteOrder.indexOf(option.value),
			nextFavId = this.#favoriteOrder[currentIndex + 1];

		if (nextFavId) {
			const nextOption = this.#options.find(opt => opt.value === nextFavId);

			if (nextOption?.favoriteClone) {
				this.#favorites.container.insertBefore(option.favoriteClone, nextOption.favoriteClone);
			} else {
				this.#favorites.container.appendChild(option.favoriteClone);
			}
		} else {
			this.#favorites.container.appendChild(option.favoriteClone);
		}

		if (!silent) {
			this.#updateFavoritesCount();

			this.#trigger("favorite", this.#favoriteOrder);
		}
	}

	#render() {
		if (this.#multiple) {
			for (const option of this.#options) {
				const active = this.#selectedValues.has(option.value);

				option.el.classList.toggle("active", active);
				option.favoriteClone?.classList?.toggle("active", active);

				for (const tab in option.clones) {
					option.clones[tab].classList.toggle("active", active);
				}
			}

			const selected = this.#options.filter(option => this.#selectedValues.has(option.value));

			this.#_selected.classList.remove("all-tags");

			if (!selected.length) {
				this.#_selected.textContent = "None";

				this.#_dropdown.removeAttribute("data-value");

				return;
			}

			const labels = selected.map(option => option.label),
				title = labels.join(", ");

			this.#_selected.textContent = labels.length <= 2 ? title : `${labels.length} selected`;

			this.#_dropdown.setAttribute("data-value", selected.map(option => option.value).join(","));

			return;
		}

		if (this.#selected === false) {
			this.#_selected.innerHTML = "";

			return;
		}

		for (const key in this.#options) {
			const option = this.#options[key];

			option.el.classList.remove("active");
			option.favoriteClone?.classList?.remove("active");

			for (const tab in option.clones) {
				option.clones[tab].classList.remove("active");
			}
		}

		const selection = this.#options[this.#selected];

		selection.el.classList.add("active");
		selection.favoriteClone?.classList?.add("active");

		for (const tab in selection.clones) {
			selection.clones[tab].classList.add("active");
		}

		this.#_selected.classList.toggle("all-tags", selection.tags.length >= this.#maxTags);

		this.#_selected.innerHTML = selection.el.innerHTML;

		this.#_dropdown.setAttribute("data-value", selection.value);
	}

	#showTooltip(title, anchor) {
		this.#hideTooltip();

		if (!title) {
			return;
		}

		const lines = title
			.split(/\r?\n/)
			.map(line => line.trim())
			.filter(Boolean);

		if (!lines.length) {
			return;
		}

		const heading = make("div", "tooltip-title");

		heading.textContent = lines.shift();

		this.#_tooltip.appendChild(heading);

		for (const line of lines) {
			if (/^[─—=\-]{3,}$/.test(line)) {
				this.#_tooltip.appendChild(make("div", "tooltip-divider"));

				continue;
			}

			const field = line.match(/^([^:\t]{1,28}):[\t ]*(.+)$/);

			if (field) {
				const row = make("div", "tooltip-row"),
					label = make("span", "tooltip-label"),
					value = make("span", "tooltip-value");

				label.textContent = field[1];
				value.textContent = field[2];

				if (field[1].startsWith(">= ")) {
					row.classList.add("tooltip-pricing-override");
				}

				row.append(label, value);

				this.#_tooltip.appendChild(row);

				continue;
			}

			const body = make("div", line.startsWith("- ") ? "tooltip-bullet" : "tooltip-body");

			body.textContent = line.startsWith("- ") ? line.slice(2) : line;

			this.#_tooltip.appendChild(body);
		}

		this.#_tooltip.classList.add("visible");

		const anchorRect = anchor.getBoundingClientRect(),
			tooltipRect = this.#_tooltip.getBoundingClientRect(),
			gap = 10,
			viewportPadding = 8,
			rightSpace = window.innerWidth - anchorRect.right,
			showRight = rightSpace >= tooltipRect.width + gap || rightSpace >= anchorRect.left,
			left = showRight ? anchorRect.right + gap : anchorRect.left - tooltipRect.width - gap,
			top = Math.min(Math.max(anchorRect.top, viewportPadding), window.innerHeight - tooltipRect.height - viewportPadding);

		this.#_tooltip.classList.toggle("side-right", showRight);
		this.#_tooltip.classList.toggle("side-left", !showRight);

		this.#_tooltip.style.left = `${Math.min(Math.max(left, viewportPadding), window.innerWidth - tooltipRect.width - viewportPadding)}px`;
		this.#_tooltip.style.top = `${Math.max(top, viewportPadding)}px`;
	}

	#hideTooltip() {
		this.#_tooltip.classList.remove("visible", "side-left", "side-right");
		this.#_tooltip.textContent = "";
	}

	#trigger(event, data) {
		this.#_select.dispatchEvent(
			new CustomEvent(event, {
				detail: data,
				bubbles: true,
			})
		);

		if (this.#events[event]) {
			for (const cb of this.#events[event]) {
				cb(data);
			}
		}
	}

	switchTab(tab = "all") {
		if (this.#activeTab) {
			const current = this.#_options;

			this.#tabScroll[this.#activeTab] = current.scrollTop;
		}

		const isAll = tab === "all",
			isFav = tab === "favorites";

		this.#all.label.classList.toggle("active", isAll);
		this.#all.container.classList.toggle("active", isAll);

		if (this.#favorites.label) {
			this.#favorites.label.classList.toggle("active", isFav);
			this.#favorites.container.classList.toggle("active", isFav);
		}

		for (const tabName in this.#tabData) {
			const tabMeta = this.#tabData[tabName],
				active = tab === tabName;

			tabMeta.label.classList.toggle("active", active);
			tabMeta.container.classList.toggle("active", active);
		}

		this.#activeTab = tab;

		const saved = this.#tabScroll[this.#activeTab];

		if (typeof saved === "number") {
			this.#_options.scrollTop = saved;
		} else {
			const selection = this.#options[this.#selected];

			let el = null;

			if (selection) {
				if (tab === "all") {
					el = selection.el;
				} else if (tab === "favorites") {
					el = selection.favoriteClone;
				} else {
					el = selection.clones?.[tab];
				}
			}

			if (el) {
				el.scrollIntoView({
					behavior: "instant",
					block: "nearest",
					inline: "nearest",
				});
			} else {
				this.#_options.scrollTop = 0;
			}
		}

		this.#_search?.focus();

		this.#trigger("tab", tab);
	}

	#makeFavorite(option) {
		option.favorite = !option.favorite;

		if (!option.favorite) {
			this.#favoriteOrder = this.#favoriteOrder.filter(val => val !== option.value);

			option.el.classList.remove("favorite");

			for (const tab in option.clones) {
				option.clones[tab].classList.remove("favorite");
			}

			if (option.favoriteClone) {
				option.favoriteClone.remove();

				option.favoriteClone = null;
			}

			this.#updateFavoritesCount();

			this.#trigger("favorite", this.#favoriteOrder);

			return;
		}

		if (!this.#favoriteOrder.includes(option.value)) {
			this.#favoriteOrder = [option.value, ...this.#favoriteOrder];
		}

		this.#createFavoriteClone(option, true);

		this.#updateFavoritesCount();

		this.#trigger("favorite", this.#favoriteOrder);
	}

	#getOptionElements(option) {
		const elements = [option.el, option.favoriteClone];

		for (const tab in option.clones) {
			elements.push(option.clones[tab]);
		}

		return elements.filter(Boolean);
	}

	#parseSubtitle(subtitle = "") {
		const text = subtitle.trim();

		if (!text) {
			return {
				text: "",
				rank: false,
				discount: false,
			};
		}

		const match = text.match(/^(.*?)\s+\((?:#(\d+)|-(\d+)%)\)$/);

		if (!match) {
			return {
				text: text,
				rank: false,
				discount: false,
			};
		}

		const rank = match[2] ? parseInt(match[2], 10) : NaN,
			discount = match[3] ? parseInt(match[3], 10) : NaN;

		return {
			text: match[1].trim() || text,
			rank: Number.isInteger(rank) && rank > 0 ? rank : false,
			discount: Number.isInteger(discount) && discount > 0 ? discount : false,
		};
	}

	#setSubtitleContent(wrapper, parsedSubtitle) {
		let subtitleEl = wrapper.querySelector(".subtitle");

		if (!parsedSubtitle.text) {
			subtitleEl?.remove();

			return false;
		}

		if (!subtitleEl) {
			subtitleEl = make("div", "subtitle");

			wrapper.appendChild(subtitleEl);
		}

		subtitleEl.textContent = "";

		const subtitleText = make("span", "subtitle-text");

		subtitleText.textContent = parsedSubtitle.text;

		subtitleEl.appendChild(subtitleText);

		if (parsedSubtitle.rank) {
			const subtitleRank = make("span", "subtitle-rank");

			subtitleRank.textContent = `#${parsedSubtitle.rank}`;

			subtitleEl.appendChild(subtitleRank);
		}

		if (parsedSubtitle.discount) {
			const subtitleDiscount = make("span", "subtitle-discount");

			subtitleDiscount.textContent = `-${parsedSubtitle.discount}%`;

			subtitleEl.appendChild(subtitleDiscount);
		}

		return parsedSubtitle.rank;
	}

	#setBenchmarkRankClasses(element, rank) {
		element.classList.remove("benchmark-ranked", "benchmark-top5", "benchmark-rank-1", "benchmark-rank-2", "benchmark-rank-3", "benchmark-rank-4", "benchmark-rank-5");

		if (!Number.isInteger(rank) || rank < 1) {
			return;
		}

		element.classList.add("benchmark-ranked");

		if (rank <= 5) {
			element.classList.add("benchmark-top5", `benchmark-rank-${rank}`);
		}
	}

	#applyOptionSubtitle(option) {
		const parsedSubtitle = this.#parseSubtitle(option.subtitle);

		for (const element of this.#getOptionElements(option)) {
			this.#setBenchmarkRankClasses(element, parsedSubtitle.rank);

			const wrapper = element.querySelector(".text-wrapper");

			if (!wrapper) {
				continue;
			}

			this.#setSubtitleContent(wrapper, parsedSubtitle);
		}
	}

	setFavorites(order) {
		this.#favoriteOrder = Array.isArray(order) ? [...order] : [];

		this.#favorites.container.innerHTML = "";

		for (const option of this.#options) {
			option.favorite = false;

			option.el.classList.remove("favorite");

			option.favoriteClone = null;

			for (const tab in option.clones) {
				option.clones[tab].classList.remove("favorite");
			}
		}

		for (const value of this.#favoriteOrder) {
			const option = this.#options.find(opt => opt.value === value);

			if (option) {
				option.favorite = true;

				this.#createFavoriteClone(option, true);
			}
		}

		this.#updateFavoritesCount();
	}

	setSubtitles(subtitles = {}) {
		for (const option of this.#options) {
			const nextSubtitle = typeof subtitles[option.value] === "string" ? subtitles[option.value] : "";

			if (option.subtitle === nextSubtitle) {
				continue;
			}

			option.subtitle = nextSubtitle;

			this.#applyOptionSubtitle(option);
		}

		this.#render();
	}

	#collectTags() {
		const tagSet = new Set();

		for (const option of this.#options) {
			for (const tag of option.tags) {
				tagSet.add(tag);
			}
		}

		this.#availableTags = Array.from(tagSet);

		this.#availableTags.sort();
	}

	#clearFilters() {
		if (!this.#_search) {
			return;
		}

		this.#_search.value = "";

		for (const tagBtn of this.#_tagFilters) {
			tagBtn.classList.remove("active");
			tagBtn.classList.remove("inactive");
		}

		this.#includeTagFilters.clear();
		this.#excludeTagFilters.clear();

		this.#filter();
	}

	#filter() {
		if (!this.#_search) {
			return;
		}

		const query = searchable(this.#_search.value),
			includeTags = Array.from(this.#includeTagFilters),
			excludeTags = Array.from(this.#excludeTagFilters);

		for (const option of this.#options) {
			const matchesSearch = !query || option.search.includes(query),
				matchesIncludeTags = !includeTags.length || includeTags.every(tag => option.tags.includes(tag)),
				matchesExcludeTags = !excludeTags.length || excludeTags.every(tag => !option.tags.includes(tag));

			if (!matchesSearch || !matchesIncludeTags || !matchesExcludeTags) {
				option.el.classList.add("filtered");
				option.favoriteClone?.classList?.add("filtered");

				for (const tab in option.clones) {
					option.clones[tab].classList.add("filtered");
				}
			} else {
				option.el.classList.remove("filtered");
				option.favoriteClone?.classList?.remove("filtered");

				for (const tab in option.clones) {
					option.clones[tab].classList.remove("filtered");
				}
			}
		}
	}

	#syncMultiple(triggerChange = true) {
		for (const option of this.#_select.options) {
			option.selected = this.#selectedValues.has(option.value);
		}

		if (triggerChange) {
			this.#_select.dispatchEvent(new Event("change"));
		}

		this.#render();
	}

	#toggle(value) {
		if (this.#selectedValues.has(value)) {
			this.#selectedValues.delete(value);
		} else {
			this.#selectedValues.add(value);
		}

		this.#syncMultiple(true);
	}

	#syncSelectedFromNative() {
		if (this.#multiple) {
			return;
		}

		const index = this.#options.findIndex(option => option.value === this.#_select.value);

		this.#selected = index === -1 ? false : index;
	}

	#set(value) {
		if (this.#multiple) {
			this.#selectedValues = new Set([value]);

			this.#syncMultiple(false);

			return;
		}

		const index = this.#options.findIndex(option => option.value === value);

		if (index === -1) {
			this.#syncSelectedFromNative();
			this.#render();

			return;
		}

		if (this.#selected === index) {
			this.#render();

			return;
		}

		this.#selected = index;

		this.#render();
	}

	sync() {
		if (this.#multiple) {
			const values = Array.from(this.#_select.options)
				.filter(option => option.selected)
				.map(option => option.value);

			this.setValues(values, false);

			return;
		}

		this.#syncSelectedFromNative();
		this.#render();
	}

	setOrder(values) {
		const ranks = new Map(values.map((value, index) => [value, index])),
			compare = (left, right) => (ranks.get(left.value) ?? Infinity) - (ranks.get(right.value) ?? Infinity),
			selected = this.#_select.value,
			nativeOptions = Array.from(this.#_select.options).sort(compare);

		this.#options.sort(compare);

		for (const option of nativeOptions) {
			this.#_select.appendChild(option);
		}

		for (const option of this.#options) {
			if (option.all) {
				this.#all.container.appendChild(option.el);
			}

			for (const tab of option.tabs) {
				this.#tabData[tab]?.container.appendChild(option.clones[tab]);
			}
		}

		if (!this.#multiple) {
			this.#_select.value = selected;
		}

		this.sync();
	}

	setNote(text, title = "") {
		this.#_note.textContent = text;
		this.#_note.title = title;
		this.#_note.hidden = !text;
	}

	setAvailable(available) {
		for (const option of this.#options) {
			if (!available || available.includes(option.value)) {
				option.el.classList.remove("unavailable");
				option.favoriteClone?.classList?.remove("unavailable");

				for (const tab in option.clones) {
					option.clones[tab].classList.remove("unavailable");
				}
			} else {
				option.el.classList.add("unavailable");
				option.favoriteClone?.classList?.add("unavailable");

				for (const tab in option.clones) {
					option.clones[tab].classList.add("unavailable");
				}
			}
		}

		if (available && !available.includes(this.#_select.value)) {
			const currentIndex = this.#options.findIndex(option => option.value === this.#_select.value),
				availableIndexes = this.#options
					.map((option, index) => ({
						index: index,
						value: option.value,
					}))
					.filter(option => available.includes(option.value));

			if (availableIndexes.length) {
				const fallback = availableIndexes.reduce((closest, option) => {
					if (!closest) {
						return option;
					}

					const closestDistance = Math.abs(closest.index - currentIndex),
						distance = Math.abs(option.index - currentIndex);

					if (distance < closestDistance) {
						return option;
					}

					if (distance === closestDistance && option.index < closest.index) {
						return option;
					}

					return closest;
				}, false);

				this.#_select.value = fallback.value;
			}
		}

		this.#syncSelectedFromNative();
		this.#render();
	}

	on(event, cb) {
		if (!this.#events[event]) {
			this.#events[event] = [];
		}

		this.#events[event].push(cb);
	}

	setValues(values, triggerChange = true) {
		if (!this.#multiple) {
			if (!values?.length) {
				return;
			}

			this.#_select.value = values[0];

			return;
		}

		const allowed = new Set(this.#options.map(option => option.value));

		this.#selectedValues = new Set((values || []).filter(value => allowed.has(value)));

		this.#syncMultiple(triggerChange);
	}

	getValues() {
		if (!this.#multiple) {
			return this.#selected === false ? [] : [this.#options[this.#selected].value];
		}

		return Array.from(this.#selectedValues);
	}
}

function searchable(text) {
	// lowercase
	text = text.toLowerCase();

	// only alpha-num
	text = text.replace(/[^\w]/g, "");

	return text.trim();
}

document.body.addEventListener("click", event => {
	const clicked = event.target.closest(".dropdown");

	document.querySelectorAll(".dropdown").forEach(element => {
		if (element === clicked) {
			return;
		}

		element.classList.remove("open");
	});
});

export function dropdown(el, maxTags = false, favorites = false, tabs = []) {
	return new Dropdown(el, maxTags, favorites, tabs);
}
