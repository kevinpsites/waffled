# Turns off the ESP-IDF component manager's "newer versions available" check.
# That check re-solves against the latest registry releases even when
# dependencies.lock is valid, and newer esp_hosted releases carry
# $CONFIG{...} rules that the 5.4 component manager can't evaluate. It raises
# instead of skipping, so every esp32-p4 build failed with
# 'Environment variable "CONFIG" is not set'. dependencies.lock stays the
# source of truth; `idf.py update-dependencies` is the deliberate way to bump.
import os

Import("env")  # noqa: F821 — injected by PlatformIO

os.environ["IDF_COMPONENT_CHECK_NEW_VERSION"] = "0"
