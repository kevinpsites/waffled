// Package fsutil holds the small best-effort size and string-budget helpers the runtime
// commands share.
package fsutil

import (
	"io/fs"
	"os"
	"path/filepath"
	"unicode/utf8"
)

// DirSize adds up the regular files under root. Symlinks are not followed: a link into
// somebody's Photos library would otherwise count as Waffled's data, and a link back
// inside root would count twice. Best-effort: unreadable entries are skipped, not fatal.
// Keep it off the polled `status` path; it walks the whole tree (apps/mac/CLAUDE.md).
func DirSize(root string) int64 {
	var total int64
	_ = filepath.WalkDir(root, func(_ string, d fs.DirEntry, err error) error {
		if err != nil || !d.Type().IsRegular() {
			return nil
		}
		if info, err := d.Info(); err == nil {
			total += info.Size()
		}
		return nil
	})
	return total
}

// FileSize is the size of path itself (not a symlink's target), or 0 when it is
// missing or a directory.
func FileSize(path string) int64 {
	info, err := os.Lstat(path)
	if err != nil || info.IsDir() {
		return 0
	}
	return info.Size()
}

// Truncate cuts s to at most maxBytes without splitting a rune, so the result stays
// valid UTF-8 (on the mDNS wire, or inside a Postgres literal).
func Truncate(s string, maxBytes int) string {
	if maxBytes <= 0 {
		return ""
	}
	if len(s) <= maxBytes {
		return s
	}
	cut := maxBytes
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut]
}

// Ellipsize is Truncate with a trailing "…" when anything was cut.
func Ellipsize(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return s
	}
	return Truncate(s, maxBytes) + "…"
}
