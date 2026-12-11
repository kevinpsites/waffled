package supervisor

import (
	"strings"
	"testing"
)

// When the schedule cannot be looked up at all, doctor must say so rather than report
// "no nightly backup is scheduled", which sends someone to install one they may have.
func TestDoctorSurfacesAScheduleLookupFailure(t *testing.T) {
	s := backupSupervisor(t)
	t.Setenv("HOME", "") // os.UserHomeDir fails, so the LaunchAgents dir is unknowable

	var got *Check
	for _, c := range s.backupChecks() {
		if c.Name == "backup schedule" {
			c := c
			got = &c
		}
	}
	if got == nil {
		t.Fatal("doctor reported no backup schedule check")
	}
	if got.Status != CheckWarn {
		t.Errorf("status = %q, want %q", got.Status, CheckWarn)
	}
	if !strings.Contains(got.Detail, "could not check") || !strings.Contains(got.Detail, "HOME") {
		t.Errorf("detail should name the lookup failure, got %q", got.Detail)
	}
}
