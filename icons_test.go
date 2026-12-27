package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/coalaura/openingrouter"
	"github.com/coalaura/whiskr/internal/paths"
)

func init() {
	log.SetTarget(io.Discard)

	var err error

	path, err = paths.ResolvePaths()
	if err != nil {
		panic(err)
	}

	env, err = LoadEnv()
	if err != nil {
		panic(err)
	}
}

func TestProviderIcons(t *testing.T) {
	registry, err := LoadProviderRegistry(context.Background())
	if err != nil {
		t.Fatal(err)

		return
	}

	seen := make(map[string]struct{})

	for name, provider := range registry {
		icon := filepath.Join("static", "public", provider.Icon)
		base := filepath.Base(icon)

		if _, ok := seen[base]; ok {
			continue
		}

		seen[base] = struct{}{}

		checkIcon(t, name, icon)
	}

	t.Logf("checked %d providers\n", len(registry))
}

func TestLabIcons(t *testing.T) {
	list, err := openingrouter.ListFrontendModels(context.Background())
	if err != nil {
		t.Fatal(err)

		return
	}

	dir := filepath.Join("static", "public", "icons")

	seen := make(map[string]struct{})

	for _, model := range list {
		lab := model.Author

		base := model.Author + ".svg"
		icon := filepath.Join(dir, base)

		if _, ok := seen[base]; ok {
			continue
		}

		seen[base] = struct{}{}

		checkIcon(t, lab, icon)
	}

	t.Logf("checked %d labs\n", len(seen))
}

func checkIcon(t *testing.T, name, icon string) {
	t.Helper()

	data, err := os.ReadFile(icon)
	if err != nil {
		if os.IsNotExist(err) {
			err = errors.New("not found")
		}

		t.Errorf("%s (%s): %s", name, icon, err)

		return
	}

	data = bytes.TrimSpace(data)

	if !bytes.HasPrefix(data, []byte(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">`)) {
		t.Errorf("%s (%s): invalid svg prefix", name, icon)

		return
	}

	if !bytes.HasSuffix(data, []byte("</svg>")) {
		t.Errorf("%s (%s): invalid svg suffix", name, icon)

		return
	}
}
