package main

import (
	"context"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/coalaura/openingrouter"
)

const providerCacheTTL = 4 * time.Hour

type ProviderInfo struct {
	Name          string
	DisplayName   string
	Icon          string
	Training      bool
	Retains       bool
	RetentionDays *int
}

type ModelProvider struct {
	Slug          string                 `json:"slug"`
	Name          string                 `json:"name"`
	Icon          string                 `json:"icon,omitempty"`
	Input         float64                `json:"input"`
	Output        float64                `json:"output"`
	CacheRead     float64                `json:"cache_read,omitempty"`
	CacheWrite    float64                `json:"cache_write,omitempty"`
	CacheWrite1H  float64                `json:"cache_write_1h,omitempty"`
	Overrides     []ModelPricingOverride `json:"overrides,omitempty"`
	Discount      float64                `json:"discount,omitempty"`
	Quantization  string                 `json:"quantization,omitempty"`
	Throughput    *float64               `json:"throughput,omitempty"`
	Latency       *float64               `json:"latency,omitempty"`
	Uptime        *float64               `json:"uptime,omitempty"`
	UptimePeriod  string                 `json:"uptime_period,omitempty"`
	Training      bool                   `json:"training"`
	Retains       bool                   `json:"retains"`
	RetentionDays *int                   `json:"retention_days,omitempty"`
}

type ProviderGroup struct {
	Name             string
	Input            float64
	Output           float64
	CacheRead        float64
	CacheWrite       float64
	CacheWrite1H     float64
	Overrides        []ModelPricingOverride
	Discount         float64
	Quantization     string
	Throughput       *float64
	Latency          *float64
	Uptime           *float64
	UptimePeriod     string
	HaveIn           bool
	HaveOut          bool
	HaveCacheRead    bool
	HaveCacheWrite   bool
	HaveCacheWrite1H bool
}

var (
	providerIconNameRgx           = regexp.MustCompile(`[^A-Za-z0-9_-]+`)
	providerQuantizationSuffixRgx = regexp.MustCompile(`(?i)\s+\((?:int4|int8|fp4|mxfp4|nvfp4|fp6|fp8|mxfp8|fp16|bf16|fp32)\)$`)

	providerMx         sync.Mutex
	providerRegistry   map[string]ProviderInfo
	providerRegistryAt time.Time

	modelProviders   = map[string][]ModelProvider{}
	modelProvidersAt = map[string]time.Time{}
)

func GetModelProviders(ctx context.Context, slug string) ([]ModelProvider, error) {
	providerMx.Lock()

	if cached, ok := modelProviders[slug]; ok && time.Since(modelProvidersAt[slug]) < providerCacheTTL {
		providerMx.Unlock()

		return cached, nil
	}

	stale, staleOK := modelProviders[slug]

	providerMx.Unlock()

	registry, err := LoadProviderRegistry(ctx)
	if err != nil {
		if staleOK {
			return stale, nil
		}

		return nil, err
	}

	response, err := OpenRouterClient(nil).GetModelEndpoints(ctx, slug)
	if err != nil {
		if staleOK {
			return stale, nil
		}

		return nil, err
	}

	groups := make(map[string]*ProviderGroup)
	order := make([]string, 0)
	groupOrder := make(map[string]int)

	for _, endpoint := range response.Endpoints {
		providerSlug := endpoint.Tag

		if providerSlug == "" {
			continue
		}

		group, ok := groups[providerSlug]
		if !ok {
			group = &ProviderGroup{Name: endpoint.ProviderName}

			groups[providerSlug] = group
			order = append(order, providerSlug)

			baseSlug := baseProviderSlug(providerSlug)
			if _, exists := groupOrder[baseSlug]; !exists {
				groupOrder[baseSlug] = len(groupOrder)
			}
		}

		discount := endpoint.Pricing.Discount

		if discount > 0 && discount > group.Discount {
			group.Discount = discount
		}

		if group.Quantization == "" && endpoint.Quantization != "" && endpoint.Quantization != openingrouter.QuantizationUnknown {
			group.Quantization = string(endpoint.Quantization)
		}

		if group.Throughput == nil && endpoint.ThroughputLast30m != nil {
			throughput := endpoint.ThroughputLast30m.P50
			group.Throughput = &throughput
		}

		if group.Latency == nil && endpoint.LatencyLast30m != nil {
			group.Latency = new(endpoint.LatencyLast30m.P50)
		}

		if group.Uptime == nil && endpoint.UptimeLast30m != nil {
			group.Uptime = endpoint.UptimeLast30m
			group.UptimePeriod = "30m"
		} else if group.Uptime == nil && endpoint.UptimeLast5m != nil {
			group.Uptime = endpoint.UptimeLast5m
			group.UptimePeriod = "5m"
		} else if group.Uptime == nil && endpoint.UptimeLast1d != nil {
			group.Uptime = endpoint.UptimeLast1d
			group.UptimePeriod = "24h"
		}

		input := float64(endpoint.Pricing.Prompt) * 1000000
		output := float64(endpoint.Pricing.Completion) * 1000000
		cacheRead := float64(endpoint.Pricing.InputCacheRead) * 1000000
		cacheWrite := float64(endpoint.Pricing.InputCacheWrite) * 1000000
		cacheWrite1H := float64(endpoint.Pricing.InputCacheWrite1H) * 1000000

		if !group.HaveIn || input < group.Input {
			group.Input = input
			group.Overrides = ParsePricingOverrides(endpoint.Pricing.Overrides)
			group.HaveIn = true
		}

		if !group.HaveOut || output < group.Output {
			group.Output = output
			group.HaveOut = true
		}

		if cacheRead > 0 && (!group.HaveCacheRead || cacheRead < group.CacheRead) {
			group.CacheRead = cacheRead
			group.HaveCacheRead = true
		}

		if cacheWrite > 0 && (!group.HaveCacheWrite || cacheWrite < group.CacheWrite) {
			group.CacheWrite = cacheWrite
			group.HaveCacheWrite = true
		}

		if cacheWrite1H > 0 && (!group.HaveCacheWrite1H || cacheWrite1H < group.CacheWrite1H) {
			group.CacheWrite1H = cacheWrite1H
			group.HaveCacheWrite1H = true
		}
	}

	sort.SliceStable(order, func(left, right int) bool {
		leftGroup := groupOrder[baseProviderSlug(order[left])]
		rightGroup := groupOrder[baseProviderSlug(order[right])]

		return leftGroup < rightGroup
	})

	providers := make([]ModelProvider, 0, len(order))

	for _, providerSlug := range order {
		group := groups[providerSlug]
		baseSlug := baseProviderSlug(providerSlug)

		info, registered := registry[providerSlug]
		if !registered {
			info = registry[baseSlug]
		}

		name := info.DisplayName
		if name == "" {
			name = info.Name
		}

		if name == "" {
			name = group.Name
		}

		if name == "" {
			name = baseSlug
		}

		if !registered {
			name = providerVariantName(name, providerSlug)

			name = providerQuantizationSuffixRgx.ReplaceAllString(name, "")
		}

		providers = append(providers, ModelProvider{
			Slug:          providerSlug,
			Name:          name,
			Icon:          info.Icon,
			Input:         group.Input,
			Output:        group.Output,
			CacheRead:     group.CacheRead,
			CacheWrite:    group.CacheWrite,
			CacheWrite1H:  group.CacheWrite1H,
			Overrides:     group.Overrides,
			Discount:      group.Discount,
			Quantization:  group.Quantization,
			Throughput:    group.Throughput,
			Latency:       group.Latency,
			Uptime:        group.Uptime,
			UptimePeriod:  group.UptimePeriod,
			Training:      info.Training,
			Retains:       info.Retains,
			RetentionDays: info.RetentionDays,
		})
	}

	providerMx.Lock()

	modelProviders[slug] = providers
	modelProvidersAt[slug] = time.Now()

	providerMx.Unlock()

	return providers, nil
}

func HandleModelProviders(w http.ResponseWriter, r *http.Request) {
	if env.IsOpenAI() {
		RespondJson(w, http.StatusOK, []ModelProvider{})

		return
	}

	slug := r.URL.Query().Get("model")

	if slug == "" {
		RespondJson(w, http.StatusOK, []ModelProvider{})

		return
	}

	providers, err := GetModelProviders(r.Context(), slug)
	if err != nil {
		log.Warnln(err)

		RespondJson(w, http.StatusOK, []ModelProvider{})

		return
	}

	RespondJson(w, http.StatusOK, providers)
}

func LoadProviderRegistry(ctx context.Context) (map[string]ProviderInfo, error) {
	providerMx.Lock()

	if providerRegistry != nil && time.Since(providerRegistryAt) < providerCacheTTL {
		registry := providerRegistry

		providerMx.Unlock()

		return registry, nil
	}

	providerMx.Unlock()

	providers, err := openingrouter.ListFrontendProviders(ctx)
	if err != nil {
		return nil, err
	}

	registry := make(map[string]ProviderInfo, len(providers))

	for _, provider := range providers {
		info := ProviderInfo{
			Name:        provider.Name,
			DisplayName: provider.DisplayName,
		}

		if provider.Icon != nil {
			info.Icon = providerIconFilename(provider.Slug)
		}

		if provider.DataPolicy != nil {
			info.Training = provider.DataPolicy.Training
			info.Retains = provider.DataPolicy.RetainsPrompts
			info.RetentionDays = provider.DataPolicy.RetentionDays
		}

		registry[provider.Slug] = info
	}

	providerMx.Lock()

	providerRegistry = registry
	providerRegistryAt = time.Now()

	providerMx.Unlock()

	return registry, nil
}

func baseProviderSlug(tag string) string {
	before, _, ok := strings.Cut(tag, "/")
	if ok {
		return before
	}

	return tag
}

func providerVariantName(name, tag string) string {
	_, variant, ok := strings.Cut(tag, "/")
	if !ok || variant == "" {
		return name
	}

	variant = strings.NewReplacer("/", " ", "-", " ", "_", " ").Replace(variant)
	words := strings.Fields(variant)

	for index, word := range words {
		if len(word) <= 2 {
			words[index] = strings.ToUpper(word)

			continue
		}

		words[index] = strings.ToUpper(word[:1]) + word[1:]
	}

	return name + " (" + strings.Join(words, " ") + ")"
}

func providerIconFilename(slug string) string {
	slug = strings.Trim(providerIconNameRgx.ReplaceAllString(slug, "-"), "-")

	return "providers/" + strings.ToLower(slug+".png")
}
