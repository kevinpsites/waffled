// Unit tests for wb_state_from_json — the device's whole API contract.
//
// Run with `pio test -e native_test`.
//
// Fixtures are shaped like GET /api/waffled-bites/device/state's response
// (apps/api/src/modules/waffledBites/waffledBites.ts). A false return means
// "keep the previous state", so the reject cases also assert `out` is untouched.
#include <unity.h>

#include <string.h>

#include "wb_state.h"

void setUp(void) {}
void tearDown(void) {}

static const char *FULL_PAYLOAD = R"json({
  "now": {"hour": 19, "minute": 5, "weekday": 2, "month": 12, "day": 9},
  "person": {"id": "p-1", "name": "Hudson", "avatarEmoji": null, "colorHex": null},
  "stars": 42,
  "routines": {
    "morning": [
      {"id": "11111111-1111-1111-1111-111111111111", "choreId": "c-1", "choreTitle": "Brush teeth",
       "emoji": null, "dueTime": "07:00", "status": "done", "rewardAmount": 2,
       "rewardCurrency": "stars", "requiresPhoto": false},
      {"id": "22222222-2222-2222-2222-222222222222", "choreId": "c-2", "choreTitle": "Make bed",
       "emoji": "x", "dueTime": "07:30", "status": "awaiting", "rewardAmount": 1,
       "rewardCurrency": "stars", "requiresPhoto": true}
    ],
    "afternoon": [
      {"id": "a-1", "choreId": "c-3", "choreTitle": "Read", "emoji": null, "dueTime": "13:00",
       "status": "pending", "rewardAmount": 3, "rewardCurrency": "stars", "requiresPhoto": false}
    ],
    "evening": [],
    "chores": [
      {"id": "ch-1", "choreId": "c-4", "choreTitle": "Feed the dog", "emoji": null, "dueTime": null,
       "status": "pending", "rewardAmount": null, "rewardCurrency": null, "requiresPhoto": false}
    ]
  },
  "settings": {
    "sound": {"on": true, "sound": "ocean", "volume": 70, "timerMin": 30},
    "night": {"on": true, "color": "blue", "brightness": 25},
    "alarm": {"on": true, "hour": 7, "min": 15, "tone": "gentleBells", "volume": 60},
    "schedules": [{"days": [1, 2, 3, 4, 5], "wakeMin": 420, "leadMin": 15, "bedtimeMin": 1170}]
  },
  "runtimeState": {
    "quiet": {"active": true, "running": false, "remainingSec": 120, "durationSec": 600},
    "timer": {"active": true, "running": true, "remainingSec": 45, "durationSec": 300},
    "wakeLight": {"state": "sleep", "wakeAtHour": 7, "wakeAtMinute": 0}
  },
  "nudge": null
})json";

static bool parse(const char *json, WbDeviceState &out)
{
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, json);
  TEST_ASSERT_FALSE_MESSAGE(err, err.c_str());
  return wb_state_from_json(doc, out);
}

// A state with every byte set, so "untouched" and "defaulted" are distinguishable.
static WbDeviceState poisoned(void)
{
  WbDeviceState s;
  memset(&s, 0x5A, sizeof s);
  return s;
}

// ── happy path ─────────────────────────────────────────────────────────────

void test_a_full_payload_fills_every_field(void)
{
  WbDeviceState s = poisoned();
  TEST_ASSERT_TRUE(parse(FULL_PAYLOAD, s));

  TEST_ASSERT_EQUAL_STRING("Hudson", s.personName);
  TEST_ASSERT_EQUAL_INT(42, s.stars);

  TEST_ASSERT_EQUAL_INT(2, s.morning.count);
  TEST_ASSERT_EQUAL_STRING("11111111-1111-1111-1111-111111111111", s.morning.tasks[0].id);
  TEST_ASSERT_EQUAL_STRING("Brush teeth", s.morning.tasks[0].title);
  TEST_ASSERT_TRUE(s.morning.tasks[0].done);
  TEST_ASSERT_FALSE(s.morning.tasks[0].awaiting);
  TEST_ASSERT_EQUAL_INT(2, s.morning.tasks[0].rewardAmount);
  TEST_ASSERT_FALSE(s.morning.tasks[0].requiresPhoto);
  TEST_ASSERT_FALSE(s.morning.tasks[1].done);
  TEST_ASSERT_TRUE(s.morning.tasks[1].awaiting);
  TEST_ASSERT_TRUE(s.morning.tasks[1].requiresPhoto);

  TEST_ASSERT_EQUAL_INT(1, s.afternoon.count);
  TEST_ASSERT_EQUAL_STRING("Read", s.afternoon.tasks[0].title);
  TEST_ASSERT_EQUAL_INT(0, s.evening.count);
  TEST_ASSERT_EQUAL_INT(1, s.chores.count);
  TEST_ASSERT_EQUAL_STRING("Feed the dog", s.chores.tasks[0].title);

  TEST_ASSERT_TRUE(s.quiet.active);
  TEST_ASSERT_FALSE(s.quiet.running);
  TEST_ASSERT_EQUAL_INT(120, s.quiet.remainingSec);
  TEST_ASSERT_EQUAL_INT(600, s.quiet.durationSec);
  TEST_ASSERT_TRUE(s.timer.active);
  TEST_ASSERT_TRUE(s.timer.running);
  TEST_ASSERT_EQUAL_INT(45, s.timer.remainingSec);
  TEST_ASSERT_EQUAL_INT(300, s.timer.durationSec);

  TEST_ASSERT_TRUE(s.wakeLight.state == WbWakeLightState::Sleep);
  TEST_ASSERT_EQUAL_INT(7, s.wakeLight.wakeAtHour);
  TEST_ASSERT_EQUAL_INT(0, s.wakeLight.wakeAtMinute);

  TEST_ASSERT_TRUE(s.sound.on);
  TEST_ASSERT_EQUAL_STRING("ocean", s.sound.tone);
  TEST_ASSERT_EQUAL_INT(70, s.sound.volume);
  TEST_ASSERT_EQUAL_INT(30, s.sound.timerMin);
  TEST_ASSERT_TRUE(s.night.on);
  TEST_ASSERT_EQUAL_STRING("blue", s.night.color);
  TEST_ASSERT_EQUAL_INT(25, s.night.brightness);
  TEST_ASSERT_TRUE(s.alarm.on);
  TEST_ASSERT_EQUAL_INT(7, s.alarm.hour);
  TEST_ASSERT_EQUAL_INT(15, s.alarm.min);
  TEST_ASSERT_EQUAL_STRING("gentleBells", s.alarm.tone);
  TEST_ASSERT_EQUAL_INT(60, s.alarm.volume);

  TEST_ASSERT_EQUAL_INT(19, s.nowHour);
  TEST_ASSERT_EQUAL_INT(5, s.nowMin);
  TEST_ASSERT_EQUAL_INT(2, s.nowWeekday);
  TEST_ASSERT_EQUAL_INT(12, s.nowMonth);
  TEST_ASSERT_EQUAL_INT(9, s.nowDay);
}

// ── rejected payloads leave the previous state alone ───────────────────────

static void assert_rejected_and_untouched(const char *json)
{
  WbDeviceState s = poisoned();
  WbDeviceState before;
  memcpy(&before, &s, sizeof s); // byte copy, so padding is compared too
  TEST_ASSERT_FALSE(parse(json, s));
  TEST_ASSERT_EQUAL_MEMORY(&before, &s, sizeof s);
}

void test_a_payload_without_person_is_rejected(void)
{
  assert_rejected_and_untouched(R"({"routines": {}, "stars": 3})");
}

void test_a_payload_without_routines_is_rejected(void)
{
  assert_rejected_and_untouched(R"({"person": {"name": "Hudson"}, "stars": 3})");
}

void test_null_person_or_routines_is_rejected(void)
{
  assert_rejected_and_untouched(R"({"person": null, "routines": {}})");
  assert_rejected_and_untouched(R"({"person": {}, "routines": null})");
}

void test_wrongly_typed_person_or_routines_is_rejected(void)
{
  assert_rejected_and_untouched(R"({"person": "Hudson", "routines": {}})");
  assert_rejected_and_untouched(R"({"person": {}, "routines": []})");
}

void test_a_non_object_root_is_rejected(void)
{
  assert_rejected_and_untouched("[]");
  assert_rejected_and_untouched("null");
  assert_rejected_and_untouched("\"state\"");
  assert_rejected_and_untouched("42");
  // e.g. an error body from a proxy rather than the API
  assert_rejected_and_untouched(R"({"error": "Unauthorized", "message": "bad token"})");
}

// Malformed JSON never reaches the parser — main.cpp's poll bails on the
// deserializeJson error. Pinned here so that contract stays true for the
// shapes a flaky link actually produces.
void test_malformed_json_fails_to_deserialize(void)
{
  const char *bad[] = {
      "",
      "{",
      R"({"person": {"name": "Hud)",
      R"({"person": {}, "routines": {},})",
      "<html>502 Bad Gateway</html>",
  };
  for (const char *json : bad)
  {
    JsonDocument doc;
    TEST_ASSERT_TRUE_MESSAGE(deserializeJson(doc, json), json);
  }
}

// ── missing / null optionals fall back to defaults ─────────────────────────

void test_a_minimal_payload_falls_back_to_documented_defaults(void)
{
  WbDeviceState s = poisoned();
  TEST_ASSERT_TRUE(parse(R"({"person": {}, "routines": {}})", s));

  TEST_ASSERT_EQUAL_STRING("Kiddo", s.personName);
  TEST_ASSERT_EQUAL_INT(0, s.stars);
  TEST_ASSERT_EQUAL_INT(0, s.morning.count);
  TEST_ASSERT_EQUAL_INT(0, s.afternoon.count);
  TEST_ASSERT_EQUAL_INT(0, s.evening.count);
  TEST_ASSERT_EQUAL_INT(0, s.chores.count);

  TEST_ASSERT_FALSE(s.quiet.active);
  TEST_ASSERT_FALSE(s.quiet.running);
  TEST_ASSERT_EQUAL_INT(0, s.quiet.remainingSec);
  TEST_ASSERT_EQUAL_INT(0, s.quiet.durationSec);
  TEST_ASSERT_FALSE(s.timer.active);
  TEST_ASSERT_FALSE(s.timer.running);
  TEST_ASSERT_EQUAL_INT(0, s.timer.remainingSec);
  TEST_ASSERT_EQUAL_INT(0, s.timer.durationSec);

  TEST_ASSERT_TRUE(s.wakeLight.state == WbWakeLightState::None);
  TEST_ASSERT_EQUAL_INT(-1, s.wakeLight.wakeAtHour);
  TEST_ASSERT_EQUAL_INT(-1, s.wakeLight.wakeAtMinute);

  TEST_ASSERT_FALSE(s.sound.on);
  TEST_ASSERT_EQUAL_STRING("white", s.sound.tone);
  TEST_ASSERT_EQUAL_INT(50, s.sound.volume);
  TEST_ASSERT_EQUAL_INT(0, s.sound.timerMin);
  TEST_ASSERT_FALSE(s.night.on);
  TEST_ASSERT_EQUAL_STRING("amber", s.night.color);
  TEST_ASSERT_EQUAL_INT(40, s.night.brightness);
  TEST_ASSERT_FALSE(s.alarm.on);
  TEST_ASSERT_EQUAL_INT(6, s.alarm.hour);
  TEST_ASSERT_EQUAL_INT(45, s.alarm.min);
  TEST_ASSERT_EQUAL_STRING("sunriseChime", s.alarm.tone);
  TEST_ASSERT_EQUAL_INT(80, s.alarm.volume);

  TEST_ASSERT_EQUAL_INT(-1, s.nowHour);
  TEST_ASSERT_EQUAL_INT(-1, s.nowMin);
  TEST_ASSERT_EQUAL_INT(-1, s.nowWeekday);
  TEST_ASSERT_EQUAL_INT(-1, s.nowMonth);
  TEST_ASSERT_EQUAL_INT(-1, s.nowDay);
}

// The route sends `person.name` straight from a row that may not exist, and
// `settings` as `{}` for a never-configured device.
void test_null_optionals_behave_like_missing_ones(void)
{
  WbDeviceState s = poisoned();
  TEST_ASSERT_TRUE(parse(R"({
    "now": null, "person": {"name": null}, "stars": null,
    "routines": {"morning": null, "afternoon": null, "evening": null, "chores": null},
    "settings": {"sound": null, "night": null, "alarm": null},
    "runtimeState": {"quiet": null, "timer": null, "wakeLight": null}
  })", s));

  TEST_ASSERT_EQUAL_STRING("Kiddo", s.personName);
  TEST_ASSERT_EQUAL_INT(0, s.stars);
  TEST_ASSERT_EQUAL_INT(0, s.morning.count);
  TEST_ASSERT_EQUAL_INT(0, s.chores.count);
  TEST_ASSERT_FALSE(s.quiet.active);
  TEST_ASSERT_TRUE(s.wakeLight.state == WbWakeLightState::None);
  TEST_ASSERT_EQUAL_STRING("white", s.sound.tone);
  TEST_ASSERT_EQUAL_INT(50, s.sound.volume);
  TEST_ASSERT_EQUAL_STRING("amber", s.night.color);
  TEST_ASSERT_EQUAL_STRING("sunriseChime", s.alarm.tone);
  TEST_ASSERT_EQUAL_INT(-1, s.nowHour);
}

// A parent who has only touched the night light still gets sound/alarm defaults,
// and a partially-set block keeps its own defaults for the fields it lacks.
void test_partial_settings_default_field_by_field(void)
{
  WbDeviceState s = poisoned();
  TEST_ASSERT_TRUE(parse(R"({"person": {}, "routines": {},
    "settings": {"sound": {"on": true}, "alarm": {"hour": 5}}})", s));

  TEST_ASSERT_TRUE(s.sound.on);
  TEST_ASSERT_EQUAL_STRING("white", s.sound.tone);
  TEST_ASSERT_EQUAL_INT(50, s.sound.volume);
  TEST_ASSERT_FALSE(s.night.on);
  TEST_ASSERT_EQUAL_INT(40, s.night.brightness);
  TEST_ASSERT_FALSE(s.alarm.on);
  TEST_ASSERT_EQUAL_INT(5, s.alarm.hour);
  TEST_ASSERT_EQUAL_INT(45, s.alarm.min);
}

void test_a_task_with_null_fields_gets_safe_defaults(void)
{
  WbDeviceState s = poisoned();
  TEST_ASSERT_TRUE(parse(R"({"person": {}, "routines": {"chores": [
    {"id": null, "choreTitle": null, "status": null, "rewardAmount": null, "requiresPhoto": null},
    {}
  ]}})", s));

  TEST_ASSERT_EQUAL_INT(2, s.chores.count);
  for (int i = 0; i < 2; i++)
  {
    const WbTask &t = s.chores.tasks[i];
    TEST_ASSERT_EQUAL_STRING("", t.id);
    TEST_ASSERT_EQUAL_STRING("Task", t.title);
    TEST_ASSERT_FALSE(t.done);
    TEST_ASSERT_FALSE(t.awaiting);
    TEST_ASSERT_EQUAL_INT(0, t.rewardAmount);
    TEST_ASSERT_FALSE(t.requiresPhoto);
  }
}

// ── wrong types never crash and never leak garbage ─────────────────────────

void test_wrongly_typed_fields_fall_back_to_defaults(void)
{
  WbDeviceState s = poisoned();
  TEST_ASSERT_TRUE(parse(R"({
    "now": "2026-12-09T19:05:00Z",
    "person": {"name": 7},
    "stars": "42",
    "routines": {"morning": {"id": "x"}, "afternoon": "nope", "evening": 3,
                 "chores": [{"id": 5, "choreTitle": ["Feed"], "status": 1,
                             "rewardAmount": "2", "requiresPhoto": "yes"}]},
    "settings": {"sound": {"on": "true", "sound": 3, "volume": "loud", "timerMin": "30"},
                 "night": [], "alarm": "07:15"},
    "runtimeState": {"quiet": [], "timer": "running",
                     "wakeLight": {"state": 2, "wakeAtHour": "7", "wakeAtMinute": null}}
  })", s));

  TEST_ASSERT_EQUAL_STRING("Kiddo", s.personName);
  TEST_ASSERT_EQUAL_INT(0, s.stars);
  TEST_ASSERT_EQUAL_INT(0, s.morning.count);
  TEST_ASSERT_EQUAL_INT(0, s.afternoon.count);
  TEST_ASSERT_EQUAL_INT(0, s.evening.count);

  TEST_ASSERT_EQUAL_INT(1, s.chores.count);
  TEST_ASSERT_EQUAL_STRING("", s.chores.tasks[0].id);
  TEST_ASSERT_EQUAL_STRING("Task", s.chores.tasks[0].title);
  TEST_ASSERT_FALSE(s.chores.tasks[0].done);
  TEST_ASSERT_EQUAL_INT(0, s.chores.tasks[0].rewardAmount);
  TEST_ASSERT_FALSE(s.chores.tasks[0].requiresPhoto);

  TEST_ASSERT_FALSE(s.sound.on);
  TEST_ASSERT_EQUAL_STRING("white", s.sound.tone);
  TEST_ASSERT_EQUAL_INT(50, s.sound.volume);
  TEST_ASSERT_EQUAL_INT(0, s.sound.timerMin);
  TEST_ASSERT_EQUAL_STRING("amber", s.night.color);
  TEST_ASSERT_EQUAL_INT(6, s.alarm.hour);

  TEST_ASSERT_FALSE(s.quiet.active);
  TEST_ASSERT_FALSE(s.timer.active);
  TEST_ASSERT_TRUE(s.wakeLight.state == WbWakeLightState::None);
  TEST_ASSERT_EQUAL_INT(-1, s.wakeLight.wakeAtHour);

  TEST_ASSERT_EQUAL_INT(-1, s.nowHour);
  TEST_ASSERT_EQUAL_INT(-1, s.nowDay);
}

// ── status and wake-light mapping ──────────────────────────────────────────

void test_task_status_maps_to_done_and_awaiting(void)
{
  WbDeviceState s = poisoned();
  TEST_ASSERT_TRUE(parse(R"({"person": {}, "routines": {"evening": [
    {"status": "done"}, {"status": "awaiting"}, {"status": "pending"},
    {"status": "skipped"}, {"status": "DONE"}
  ]}})", s));

  TEST_ASSERT_EQUAL_INT(5, s.evening.count);
  const bool done[] = {true, false, false, false, false};
  const bool awaiting[] = {false, true, false, false, false};
  for (int i = 0; i < 5; i++)
  {
    TEST_ASSERT_EQUAL(done[i], s.evening.tasks[i].done);
    TEST_ASSERT_EQUAL(awaiting[i], s.evening.tasks[i].awaiting);
  }
}

static WbWakeLightState wake_state_of(const char *stateJson)
{
  char json[160];
  snprintf(json, sizeof json,
           R"({"person": {}, "routines": {}, "runtimeState": {"wakeLight": {"state": %s}}})", stateJson);
  WbDeviceState s = poisoned();
  TEST_ASSERT_TRUE(parse(json, s));
  return s.wakeLight.state;
}

void test_wake_light_state_strings_map_to_the_enum(void)
{
  TEST_ASSERT_TRUE(wake_state_of("\"sleep\"") == WbWakeLightState::Sleep);
  TEST_ASSERT_TRUE(wake_state_of("\"warn\"") == WbWakeLightState::Warn);
  TEST_ASSERT_TRUE(wake_state_of("\"wake\"") == WbWakeLightState::Wake);
  TEST_ASSERT_TRUE(wake_state_of("\"none\"") == WbWakeLightState::None);
  // An unknown state from a newer server must not force-lock the screen.
  TEST_ASSERT_TRUE(wake_state_of("\"party\"") == WbWakeLightState::None);
  TEST_ASSERT_TRUE(wake_state_of("\"\"") == WbWakeLightState::None);
}

// ── bounds: the fixed-size buffers never overrun ───────────────────────────

void test_a_routine_is_capped_at_the_max_task_count(void)
{
  char json[1024];
  int n = snprintf(json, sizeof json, R"({"person": {}, "routines": {"morning": [)");
  for (int i = 0; i < WB_MAX_TASKS + 3; i++)
    n += snprintf(json + n, sizeof json - n, R"(%s{"choreTitle": "T%d"})", i ? "," : "", i);
  snprintf(json + n, sizeof json - n, "]}}");

  WbDeviceState s = poisoned();
  TEST_ASSERT_TRUE(parse(json, s));
  TEST_ASSERT_EQUAL_INT(WB_MAX_TASKS, s.morning.count);
  TEST_ASSERT_EQUAL_STRING("T7", s.morning.tasks[WB_MAX_TASKS - 1].title);
  // The neighbouring routine is still parsed independently.
  TEST_ASSERT_EQUAL_INT(0, s.afternoon.count);
}

void test_long_strings_are_truncated_and_terminated(void)
{
  char longStr[200];
  memset(longStr, 'x', sizeof longStr - 1);
  longStr[sizeof longStr - 1] = '\0';

  char json[1600];
  snprintf(json, sizeof json, R"({"person": {"name": "%s"}, "routines": {"morning": [
      {"id": "%s", "choreTitle": "%s", "status": "done", "rewardAmount": 9}]},
    "settings": {"sound": {"sound": "%s"}, "night": {"color": "%s"}, "alarm": {"tone": "%s"}}})",
           longStr, longStr, longStr, longStr, longStr, longStr);

  WbDeviceState s = poisoned();
  TEST_ASSERT_TRUE(parse(json, s));

  TEST_ASSERT_EQUAL_size_t(WB_NAME_LEN - 1, strlen(s.personName));
  TEST_ASSERT_EQUAL_size_t(WB_ID_LEN - 1, strlen(s.morning.tasks[0].id));
  TEST_ASSERT_EQUAL_size_t(WB_TITLE_LEN - 1, strlen(s.morning.tasks[0].title));
  TEST_ASSERT_EQUAL_size_t(WB_TONE_LEN - 1, strlen(s.sound.tone));
  TEST_ASSERT_EQUAL_size_t(WB_COLOR_LEN - 1, strlen(s.night.color));
  TEST_ASSERT_EQUAL_size_t(WB_TONE_LEN - 1, strlen(s.alarm.tone));
  // Fields laid out after the buffers are intact.
  TEST_ASSERT_TRUE(s.morning.tasks[0].done);
  TEST_ASSERT_EQUAL_INT(9, s.morning.tasks[0].rewardAmount);
  TEST_ASSERT_EQUAL_INT(50, s.sound.volume);
  TEST_ASSERT_EQUAL_INT(40, s.night.brightness);
  TEST_ASSERT_EQUAL_INT(80, s.alarm.volume);
}

// liveState in main.cpp is reused across polls, so a shorter routine must not
// leave the previous poll's count behind.
void test_reparsing_into_the_same_state_replaces_the_routines(void)
{
  WbDeviceState s = poisoned();
  TEST_ASSERT_TRUE(parse(FULL_PAYLOAD, s));
  TEST_ASSERT_EQUAL_INT(2, s.morning.count);

  TEST_ASSERT_TRUE(parse(R"({"person": {"name": "Ada"}, "routines": {"morning": []}})", s));
  TEST_ASSERT_EQUAL_STRING("Ada", s.personName);
  TEST_ASSERT_EQUAL_INT(0, s.morning.count);
  TEST_ASSERT_EQUAL_INT(0, s.afternoon.count);
  TEST_ASSERT_EQUAL_INT(0, s.chores.count);
  TEST_ASSERT_FALSE(s.sound.on);
  TEST_ASSERT_TRUE(s.wakeLight.state == WbWakeLightState::None);
}

// ── main ───────────────────────────────────────────────────────────────────

int main(void)
{
  UNITY_BEGIN();
  RUN_TEST(test_a_full_payload_fills_every_field);
  RUN_TEST(test_a_payload_without_person_is_rejected);
  RUN_TEST(test_a_payload_without_routines_is_rejected);
  RUN_TEST(test_null_person_or_routines_is_rejected);
  RUN_TEST(test_wrongly_typed_person_or_routines_is_rejected);
  RUN_TEST(test_a_non_object_root_is_rejected);
  RUN_TEST(test_malformed_json_fails_to_deserialize);
  RUN_TEST(test_a_minimal_payload_falls_back_to_documented_defaults);
  RUN_TEST(test_null_optionals_behave_like_missing_ones);
  RUN_TEST(test_partial_settings_default_field_by_field);
  RUN_TEST(test_a_task_with_null_fields_gets_safe_defaults);
  RUN_TEST(test_wrongly_typed_fields_fall_back_to_defaults);
  RUN_TEST(test_task_status_maps_to_done_and_awaiting);
  RUN_TEST(test_wake_light_state_strings_map_to_the_enum);
  RUN_TEST(test_a_routine_is_capped_at_the_max_task_count);
  RUN_TEST(test_long_strings_are_truncated_and_terminated);
  RUN_TEST(test_reparsing_into_the_same_state_replaces_the_routines);
  UNITY_END();
  return 0;
}
