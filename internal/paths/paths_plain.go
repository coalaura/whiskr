//go:build !desktop || !release

package paths

import (
	"os"
	"path/filepath"
)

func ResolvePaths() (Paths, error) {
	cwd, err := os.Getwd()
	if err != nil {
		return Paths{}, err
	}

	data := filepath.Join(cwd, "data")

	return Paths{
		Config:           filepath.Join(cwd, "config.yml"),
		Settings:         filepath.Join(data, "settings.yml"),
		HuggingFaceCache: filepath.Join(data, "huggingface.yml"),
		Prompts:          filepath.Join(cwd, "prompts"),
		VocabularyCache:  filepath.Join(data, "vocabulary.tiktoken"),
	}, nil
}
