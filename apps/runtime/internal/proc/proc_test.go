package proc

import (
	"os"
	"syscall"
	"testing"
)

func withProbe(t *testing.T, fn func(int) error) {
	t.Helper()
	orig := probe
	probe = fn
	t.Cleanup(func() { probe = orig })
}

// EPERM is the kernel saying "it exists, but it is not yours" — another account on a
// shared Mac, or a root LaunchDaemon. Reading it as dead lets stop/uninstall/relocate walk
// past a live server.
func TestAliveCountsEPERMAsAlive(t *testing.T) {
	withProbe(t, func(int) error { return os.NewSyscallError("kill", syscall.EPERM) })
	if !Alive(4242) {
		t.Error("Alive = false for a process that answered EPERM")
	}
}

func TestAliveCountsESRCHAsDead(t *testing.T) {
	withProbe(t, func(int) error { return syscall.ESRCH })
	if Alive(4242) {
		t.Error("Alive = true for a process that answered ESRCH")
	}
}

func TestAliveRejectsNonPositivePids(t *testing.T) {
	withProbe(t, func(int) error { return nil })
	for _, pid := range []int{0, -1} {
		if Alive(pid) {
			t.Errorf("Alive(%d) = true; pid <= 0 must never be probed", pid)
		}
	}
}

func TestAliveAgainstRealProcesses(t *testing.T) {
	if !Alive(os.Getpid()) {
		t.Error("this process should be reported alive")
	}
	if os.Getuid() == 0 {
		t.Skip("running as root: every signal is permitted, so pid 1 gives no EPERM")
	}
	// pid 1 is launchd on macOS and init on Linux: always running, never ours.
	if !Alive(1) {
		t.Error("Alive(1) = false; a running process we may not signal is still running")
	}
}
