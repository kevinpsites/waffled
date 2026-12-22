// Package proc answers questions about processes this program did not spawn, by pid —
// which is how status, stop, uninstall and relocate work across invocations.
package proc

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
)

// probe sends signal 0: the existence and permission checks without delivering anything.
// A package var so tests can stand in for a process owned by another user.
var probe = func(pid int) error {
	return Signal(pid, syscall.Signal(0))
}

// Alive reports whether pid is running. EPERM counts as alive: the process exists but
// belongs to someone else (another account on a shared Mac, a root LaunchDaemon), and
// reading that as dead would let stop, uninstall or relocate walk past a live server.
func Alive(pid int) bool {
	if pid <= 0 {
		return false
	}
	err := probe(pid)
	return err == nil || errors.Is(err, syscall.EPERM)
}

// Signal delivers sig to pid.
func Signal(pid int, sig syscall.Signal) error {
	p, err := os.FindProcess(pid)
	if err != nil {
		return err
	}
	return p.Signal(sig)
}

// WritePidfile records pid at path, creating the directory owner-only if needed.
func WritePidfile(path string, pid int) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	return os.WriteFile(path, []byte(strconv.Itoa(pid)+"\n"), 0o600)
}

// ReadPidfile returns the pid recorded at path. A missing file surfaces the os error
// unwrapped (so callers can test fs.ErrNotExist); anything not a positive integer is an error.
func ReadPidfile(path string) (int, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return 0, err
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil {
		return 0, fmt.Errorf("%s does not contain a pid: %w", path, err)
	}
	if pid <= 0 {
		return 0, fmt.Errorf("%s contains an implausible pid %d", path, pid)
	}
	return pid, nil
}
