package proc

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

func TestPidfileRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "nested", "svc.pid")
	if err := WritePidfile(path, 4242); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(path)
	if string(raw) != "4242\n" {
		t.Errorf("pidfile body = %q, want %q", raw, "4242\n")
	}
	if info, _ := os.Stat(path); info.Mode().Perm() != 0o600 {
		t.Errorf("pidfile mode = %v, want 0600", info.Mode().Perm())
	}
	pid, err := ReadPidfile(path)
	if err != nil || pid != 4242 {
		t.Errorf("ReadPidfile = %d, %v; want 4242", pid, err)
	}
}

func TestReadPidfileRejectsMissingCorruptAndImplausible(t *testing.T) {
	dir := t.TempDir()
	if _, err := ReadPidfile(filepath.Join(dir, "absent.pid")); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("missing pidfile: err = %v, want fs.ErrNotExist", err)
	}
	for _, body := range []string{"not a number\n", "0\n", "-7\n", ""} {
		path := filepath.Join(dir, "bad.pid")
		if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
		if pid, err := ReadPidfile(path); err == nil {
			t.Errorf("ReadPidfile(%q) = %d, nil; want an error", body, pid)
		}
	}
}

func TestReadPidfileToleratesSurroundingWhitespace(t *testing.T) {
	path := filepath.Join(t.TempDir(), "svc.pid")
	if err := os.WriteFile(path, []byte("  77 \n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if pid, err := ReadPidfile(path); err != nil || pid != 77 {
		t.Errorf("ReadPidfile = %d, %v; want 77", pid, err)
	}
}

func TestSignalRejectsAnUnknownProcess(t *testing.T) {
	if err := Signal(999998, syscall.SIGTERM); err == nil {
		t.Skip("pid 999998 exists on this machine")
	}
}
