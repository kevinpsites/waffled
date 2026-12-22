package fsutil

import (
	"os"
	"path/filepath"
	"testing"
	"unicode/utf8"
)

func write(t *testing.T, path string, n int) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, make([]byte, n), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestDirSizeCountsRegularFilesAndSkipsSymlinks(t *testing.T) {
	root := t.TempDir()
	write(t, filepath.Join(root, "a"), 100)
	write(t, filepath.Join(root, "sub", "b"), 23)
	outside := filepath.Join(t.TempDir(), "big")
	write(t, outside, 5000)
	if err := os.Symlink(outside, filepath.Join(root, "link")); err != nil {
		t.Fatal(err)
	}
	if got := DirSize(root); got != 123 {
		t.Errorf("DirSize = %d, want 123", got)
	}
	if got := DirSize(filepath.Join(root, "absent")); got != 0 {
		t.Errorf("DirSize(missing) = %d, want 0", got)
	}
}

func TestFileSize(t *testing.T) {
	dir := t.TempDir()
	write(t, filepath.Join(dir, "f"), 42)
	if got := FileSize(filepath.Join(dir, "f")); got != 42 {
		t.Errorf("FileSize = %d, want 42", got)
	}
	if got := FileSize(filepath.Join(dir, "absent")); got != 0 {
		t.Errorf("FileSize(missing) = %d, want 0", got)
	}
	if got := FileSize(dir); got != 0 {
		t.Errorf("FileSize(dir) = %d, want 0", got)
	}
}

func TestTruncateCutsOnARuneBoundary(t *testing.T) {
	cases := []struct {
		in   string
		max  int
		want string
	}{
		{"short", 10, "short"},
		{"exact", 5, "exact"},
		{"abcdef", 3, "abc"},
		{"héllo", 2, "h"}, // é is two bytes; cutting at 2 would split it
		{"anything", 0, ""},
		{"anything", -1, ""},
	}
	for _, c := range cases {
		got := Truncate(c.in, c.max)
		if got != c.want || !utf8.ValidString(got) {
			t.Errorf("Truncate(%q, %d) = %q, want %q", c.in, c.max, got, c.want)
		}
	}
}

func TestEllipsizeMarksOnlyACutString(t *testing.T) {
	if got := Ellipsize("short", 10); got != "short" {
		t.Errorf("Ellipsize(uncut) = %q", got)
	}
	if got := Ellipsize("héllo", 2); got != "h…" {
		t.Errorf("Ellipsize = %q, want %q", got, "h…")
	}
}
