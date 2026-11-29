package main

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/coalaura/openingrouter"
)

type ModelPricing struct {
	Input        float64                `json:"input"`
	Output       float64                `json:"output"`
	CacheRead    float64                `json:"cache_read,omitempty"`
	CacheWrite   float64                `json:"cache_write,omitempty"`
	CacheWrite1H float64                `json:"cache_write_1h,omitempty"`
	Image        *ImagePricing          `json:"image,omitempty"`
	Overrides    []ModelPricingOverride `json:"overrides,omitempty"`
}

type ModelPricingOverride struct {
	MinInputTokens int     `json:"min_input_tokens"`
	Input          float64 `json:"input"`
	Output         float64 `json:"output"`
	CacheRead      float64 `json:"cache_read,omitempty"`
	CacheWrite     float64 `json:"cache_write,omitempty"`
	CacheWrite1H   float64 `json:"cache_write_1h,omitempty"`
}

type ModelBenchmarks struct {
	Intelligence float64 `json:"intelligence,omitempty"`
	Coding       float64 `json:"coding,omitempty"`
	Agentic      float64 `json:"agentic,omitempty"`
}

type ModelContext struct {
	Total      int  `json:"total"`
	Prompt     *int `json:"prompt"`
	Completion int  `json:"completion"`
}

// gost:preserve-layout
type Model struct {
	ID          string           `json:"id"`
	Slug        string           `json:"slug"`
	HFSlug      string           `json:"hf_slug,omitempty"`
	Created     int64            `json:"created"`
	Name        string           `json:"name"`
	Description string           `json:"description"`
	Pricing     ModelPricing     `json:"pricing"`
	Context     ModelContext     `json:"context"`
	Benchmarks  *ModelBenchmarks `json:"benchmarks,omitempty"`
	Tags        []string         `json:"tags,omitempty"`
	Author      string           `json:"author,omitempty"`

	Reasoning       bool     `json:"reasoning"`
	ReasoningLevels []string `json:"reasoning_levels,omitempty"`
	Voices          []string `json:"voices,omitempty"`

	IsRouter   bool `json:"is_router"`
	IsTextOnly bool `json:"-"`

	Vision bool `json:"-"`
	JSON   bool `json:"-"`
	Tools  bool `json:"-"`
	Images bool `json:"-"`
	Audio  bool `json:"-"`
	Text   bool `json:"-"`

	InputAudio bool `json:"input_audio,omitempty"`
	InputVideo bool `json:"input_video,omitempty"`
}

const ModelShortIDPrefix = "ws-"

var (
	modelMx sync.RWMutex

	AudioList  []*Model
	ModelList  []*Model
	ModelMap   map[string]*Model
	ModelIDMap map[string]*Model
)

func (p ModelPricing) Effective(inputTokenCount int) (float64, float64) {
	effectiveIn := p.Input
	effectiveOut := p.Output

	if len(p.Overrides) > 0 {
		for _, override := range p.Overrides {
			if inputTokenCount < override.MinInputTokens {
				continue
			}

			effectiveIn = override.Input
			effectiveOut = override.Output
		}
	}

	return effectiveIn, effectiveOut
}

func GetModel(name string) *Model {
	modelMx.RLock()
	defer modelMx.RUnlock()

	return ModelMap[name]
}

func StartModelUpdateLoop() error {
	err := LoadModels()
	if err != nil {
		return err
	}

	go func() {
		ticker := time.NewTicker(time.Duration(env.Settings.RefreshInterval) * time.Minute)

		for range ticker.C {
			err := LoadModels()
			if err != nil {
				log.Warnln(err)
			}
		}
	}()

	return nil
}

func LoadModels() error {
	log.Println("Refreshing model list...")

	if env.IsOpenAI() {
		return LoadOpenAIModels()
	}

	base, err := OpenRouterListModels(context.Background())
	if err != nil {
		return err
	}

	list, err := openingrouter.ListFrontendModels(context.Background())
	if err != nil {
		return err
	}

	sort.Slice(list, func(i, j int) bool {
		return list[i].CreatedAt.After(list[j].CreatedAt.Time)
	})

	var (
		newModelList  = make([]*Model, 0, len(list))
		newAudioList  = make([]*Model, 0, len(list))
		newModelMap   = make(map[string]*Model, len(list))
		newModelIDMap = make(map[string]*Model, len(list))
	)

	for _, model := range list {
		if IsBatchModel(model.Slug, model.Name) {
			continue
		}

		canText := model.Endpoint != nil && slices.Contains(model.OutputModalities, "text")
		// TTS voices identify speech support independently of chat endpoint metadata.
		canSpeak := env.Models.TextToSpeech && len(model.SupportedTTSVoices) > 0

		if !canText && !canSpeak {
			continue
		}

		var (
			input        float64
			output       float64
			cacheRead    float64
			cacheWrite   float64
			cacheWrite1H float64

			overrides []ModelPricingOverride

			benchmarks *ModelBenchmarks
			voices     []string
			context    ModelContext
		)

		if canSpeak {
			voices = model.SupportedTTSVoices
		}

		if model.Endpoint != nil {
			context = ModelContext{
				Total:      model.Endpoint.ContextLength,
				Prompt:     model.Endpoint.MaxPromptTokens,
				Completion: model.Endpoint.MaxCompletionTokens,
			}
		}

		if full, ok := base[model.Slug]; ok {
			input = full.Pricing.Prompt.Float64()
			output = full.Pricing.Completion.Float64()

			cacheRead = full.Pricing.InputCacheRead.Float64()
			cacheWrite = full.Pricing.InputCacheWrite.Float64()
			cacheWrite1H = full.Pricing.InputCacheWrite1H.Float64()

			overrides = ParsePricingOverrides(full.Pricing.Overrides)

			benchmarks = GetModelBenchmarks(full)
		} else if model.Endpoint != nil && model.Endpoint.Pricing != nil {
			input = model.Endpoint.Pricing.Prompt.Float64()
			output = model.Endpoint.Pricing.Completion.Float64()

			cacheRead = model.Endpoint.Pricing.InputCacheRead.Float64()
			cacheWrite = model.Endpoint.Pricing.InputCacheWrite.Float64()

			overrides = ParsePricingOverrides(model.Endpoint.Pricing.Overrides)
		}

		slug := GetFullModelSlug(model.Slug, model.Name)

		m := &Model{
			ID:          GetModelShortID(slug),
			Slug:        slug,
			Created:     model.CreatedAt.Unix(),
			Name:        CleanModelName(model.Author, model.ShortName),
			Description: model.Description,
			Author:      model.Author,

			Voices: voices,

			Benchmarks: benchmarks,
			Pricing: ModelPricing{
				Input:        input * 1000000,
				Output:       output * 1000000,
				CacheRead:    cacheRead * 1000000,
				CacheWrite:   cacheWrite * 1000000,
				CacheWrite1H: cacheWrite1H * 1000000,
				Image:        ImageModelPricing[slug],

				Overrides: overrides,
			},
			Context: context,

			IsRouter:   strings.EqualFold(model.Group, "router"),
			IsTextOnly: canText && len(model.OutputModalities) == 1,
		}

		if model.Endpoint != nil {
			GetModelTags(model, m)
		}

		if model.HFSlug != nil {
			m.HFSlug = strings.TrimSpace(*model.HFSlug)
		}

		if canText {
			if env.Models.filters != nil {
				matched, err := env.Models.filters.Match(m)
				if err != nil {
					return err
				}

				canText = matched
			}
		}

		if canText {
			newModelList = append(newModelList, m)
			newModelIDMap[m.ID] = m
		}

		if canSpeak {
			newAudioList = append(newAudioList, m)
		}

		if canText || canSpeak {
			newModelMap[slug] = m
		}
	}

	log.Printf("Loaded %d models\n", len(newModelList))

	modelMx.Lock()

	AudioList = newAudioList
	ModelList = newModelList
	ModelMap = newModelMap
	ModelIDMap = newModelIDMap

	modelMx.Unlock()

	if settings != nil && settings.MigrateFavoriteModelIDs(newModelList) {
		settings.ScheduleStore()
	}

	return nil
}

func GetModelShortID(slug string) string {
	input := make([]byte, 0, 14+len(slug))

	input = append(input, "whiskr-id/v02\x00"...)
	input = append(input, slug...)

	sum := sha256.Sum256(input)

	return ModelShortIDPrefix + base64.RawURLEncoding.EncodeToString(sum[:8])
}

func IsModelShortID(id string) bool {
	if !strings.HasPrefix(id, ModelShortIDPrefix) {
		return false
	}

	data, err := base64.RawURLEncoding.DecodeString(id[len(ModelShortIDPrefix):])
	return err == nil && len(data) == 8
}

func GetModelBenchmarks(model openingrouter.Model) *ModelBenchmarks {
	benchmarks := model.Benchmarks
	if benchmarks == nil {
		return nil
	}

	artificial := benchmarks.ArtificialAnalysis
	if artificial == nil {
		return nil
	}

	intelligence := artificial.IntelligenceIndex
	coding := artificial.CodingIndex
	agentic := artificial.AgenticIndex

	if intelligence == nil && coding == nil && agentic == nil {
		return nil
	}

	var result ModelBenchmarks

	if intelligence != nil {
		result.Intelligence = *intelligence
	}

	if coding != nil {
		result.Coding = *coding
	}

	if agentic != nil {
		result.Agentic = *agentic
	}

	return &result
}

func GetModelTags(model openingrouter.FrontendModel, m *Model) {
	for _, parameter := range model.Endpoint.SupportedParameters {
		switch parameter {
		case "reasoning":
			m.Reasoning = true

			reasoning := model.ReasoningConfig

			if reasoning != nil {
				m.ReasoningLevels = reasoning.SupportedReasoningEfforts
			}

			m.Tags = append(m.Tags, "reasoning")
		case "response_format":
			m.JSON = true

			m.Tags = append(m.Tags, "json")
		case "tools":
			m.Tools = true

			m.Tags = append(m.Tags, "tools")
		}
	}

	for _, modality := range model.InputModalities {
		switch modality {
		case "image":
			m.Vision = true

			m.Tags = append(m.Tags, "vision")
		case "audio":
			m.InputAudio = true
		case "video":
			m.InputVideo = true
		}
	}

	for _, modality := range model.OutputModalities {
		switch modality {
		case "image":
			m.Images = true

			m.Tags = append(m.Tags, "image_gen")
		case "text":
			m.Text = true
		case "audio":
			m.Audio = true
		}
	}

	if model.Endpoint.IsFree {
		m.Tags = append(m.Tags, "free")
	}

	sort.Strings(m.Tags)
}

func CleanModelName(author, name string) string {
	if len(name) < len(author) {
		return name
	}

	if !strings.EqualFold(name[:len(author)], author) {
		return name
	}

	trimmed := strings.TrimSpace(name[len(author):])

	// Special case, we trimmed too much
	if len(trimmed) < 3 || HasVersionPrefix(trimmed) {
		return name
	}

	return trimmed
}

func HasModelListChanged(list []openingrouter.FrontendModel) bool {
	modelMx.RLock()
	defer modelMx.RUnlock()

	if len(list) != len(ModelList) {
		return true
	}

	for i, model := range list {
		if ModelList[i].Slug != model.Slug {
			return true
		}
	}

	return false
}

func HasVersionPrefix(str string) bool {
	ln := len(str)

	// "v123"
	if ln >= 2 && strings.EqualFold(str[:1], "v") && isDigit(str[1]) {
		return true
	}

	// "Mk123"
	if ln >= 3 && strings.EqualFold(str[:2], "mk") && isDigit(str[2]) {
		return true
	}

	// "1.2"
	return ln > 0 && isDigit(str[0])
}

func IsBatchModel(slug, name string) bool {
	if strings.HasSuffix(slug, ":batch") {
		return true
	}

	return strings.HasSuffix(strings.ToLower(name), " (batch)")
}

func GetFullModelSlug(slug, name string) string {
	if strings.HasSuffix(slug, ":free") {
		return slug
	} else if strings.HasSuffix(strings.ToLower(name), " (free)") {
		return slug + ":free"
	}

	if strings.HasSuffix(slug, ":thinking") {
		return slug
	} else if strings.HasSuffix(strings.ToLower(name), " (thinking)") {
		return slug + ":thinking"
	}

	return slug
}

func ParsePricingOverrides[T openingrouter.ModelPricingOverride | openingrouter.FrontendPricingOverride](overrides []T) []ModelPricingOverride {
	if len(overrides) == 0 {
		return nil
	}

	result := make([]ModelPricingOverride, 0, len(overrides))

	for _, sourceOverride := range overrides {
		switch override := any(sourceOverride).(type) {
		case openingrouter.ModelPricingOverride:
			if override.MinPromptTokens == nil {
				continue
			}

			result = append(result, ModelPricingOverride{
				MinInputTokens: int(*override.MinPromptTokens),
				Input:          override.Prompt.Float64() * 1000000,
				Output:         override.Completion.Float64() * 1000000,
				CacheRead:      override.InputCacheRead.Float64() * 1000000,
				CacheWrite:     override.InputCacheWrite.Float64() * 1000000,
				CacheWrite1H:   override.InputCacheWrite1H.Float64() * 1000000,
			})

		case openingrouter.FrontendPricingOverride:
			if override.MinPromptTokens == nil {
				continue
			}

			result = append(result, ModelPricingOverride{
				MinInputTokens: int(*override.MinPromptTokens),
				Input:          override.Prompt.Float64() * 1000000,
				Output:         override.Completion.Float64() * 1000000,
				CacheRead:      override.InputCacheRead.Float64() * 1000000,
				CacheWrite:     override.InputCacheWrite.Float64() * 1000000,
				CacheWrite1H:   override.InputCacheWrite1H.Float64() * 1000000,
			})

		default:
			panic("unsupported pricing override type")
		}
	}

	return result
}

func isDigit(ch byte) bool {
	return ch >= '0' && ch <= '9'
}
