// Unit tests for wb_voice.h — push-to-talk endpointing and the reply play buffer.
//
// Run with `pio test -e native_test -f test_voice`.
#include <unity.h>

#include <stdlib.h>
#include <string.h>

#include "wb_voice.h"

void setUp(void) {}
void tearDown(void) {}

// 32 ms blocks, like the firmware's mic loop.
static WbPttState feed(WbPtt &p, float db, uint32_t fromMs, uint32_t toMs)
{
  WbPttState s = p.state();
  for (uint32_t t = fromMs; t < toMs && s == WbPttState::Listening; t += 32) s = p.onBlock(db, t);
  return s;
}

static WbPtt listening_in_a_quiet_room()
{
  WbPtt p;
  for (int i = 0; i < 50; i++) p.idleLevel(-58.0f);
  p.start(0);
  return p;
}

static void test_speech_then_silence_ends_the_utterance(void)
{
  WbPtt p = listening_in_a_quiet_room();
  TEST_ASSERT_EQUAL(WbPttState::Listening, feed(p, -35.0f, 0, 2000));
  TEST_ASSERT_TRUE(p.heardSpeech());
  TEST_ASSERT_EQUAL(WbPttState::Listening, feed(p, -58.0f, 2000, 2700));
  TEST_ASSERT_EQUAL(WbPttState::Done, feed(p, -58.0f, 2700, 3200));
}

static void test_a_pause_shorter_than_the_silence_window_does_not_end_it(void)
{
  WbPtt p = listening_in_a_quiet_room();
  feed(p, -35.0f, 0, 1000);
  feed(p, -58.0f, 1000, 1600);
  TEST_ASSERT_EQUAL(WbPttState::Listening, feed(p, -35.0f, 1600, 2500));
}

static void test_nothing_said_cancels(void)
{
  WbPtt p = listening_in_a_quiet_room();
  TEST_ASSERT_EQUAL(WbPttState::Listening, feed(p, -58.0f, 0, 4900));
  TEST_ASSERT_EQUAL(WbPttState::Cancelled, feed(p, -58.0f, 4900, 5200));
}

static void test_the_room_noise_floor_sets_the_threshold(void)
{
  WbPtt p;
  for (int i = 0; i < 50; i++) p.idleLevel(-40.0f); // a noisy room
  TEST_ASSERT_FLOAT_WITHIN(1.0f, -40.0f, p.noiseFloorDb());
  p.start(0);
  feed(p, -35.0f, 0, 1000); // only 5 dB over the room: not speech
  TEST_ASSERT_FALSE(p.heardSpeech());
}

static void test_loud_noise_does_not_drag_the_floor_up_quickly(void)
{
  WbPtt p;
  for (int i = 0; i < 50; i++) p.idleLevel(-58.0f);
  for (int i = 0; i < 10; i++) p.idleLevel(-20.0f); // someone talking before the tap
  TEST_ASSERT_TRUE(p.noiseFloorDb() < -50.0f);
}

static void test_utterance_is_capped(void)
{
  WbPtt p = listening_in_a_quiet_room();
  TEST_ASSERT_EQUAL(WbPttState::Done, feed(p, -30.0f, 0, 20000));
  TEST_ASSERT_TRUE(p.state() == WbPttState::Done);
}

static void test_second_tap_ends_early(void)
{
  WbPtt p = listening_in_a_quiet_room();
  feed(p, -35.0f, 0, 500);
  p.tap(500);
  TEST_ASSERT_EQUAL(WbPttState::Done, p.state());

  WbPtt q = listening_in_a_quiet_room();
  q.tap(300); // tapped again before saying anything
  TEST_ASSERT_EQUAL(WbPttState::Cancelled, q.state());
}

// ── play buffer ──────────────────────────────────────────────────────────────

static uint8_t mem[4096];

static void chunk(uint8_t *out, uint8_t fill, uint16_t len) { memset(out, fill, len); }

static void test_plays_in_order_as_chunks_arrive(void)
{
  WbPlayBuffer b;
  TEST_ASSERT_TRUE(b.begin(mem, sizeof(mem), 10, 4)); // chunks of 4, 4, 2 bytes
  uint8_t c[4];
  chunk(c, 1, 4);
  TEST_ASSERT_TRUE(b.put(0, c, 4));
  TEST_ASSERT_EQUAL_UINT32(4, b.contiguousBytes());
  int16_t out[8];
  TEST_ASSERT_EQUAL_UINT32(2, b.read(out, 8)); // 4 bytes = 2 samples available
  TEST_ASSERT_EQUAL_UINT32(0, b.read(out, 8)); // waiting on chunk 1
  TEST_ASSERT_FALSE(b.finished());
}

static void test_an_out_of_order_chunk_waits_for_the_gap(void)
{
  WbPlayBuffer b;
  b.begin(mem, sizeof(mem), 10, 4);
  uint8_t c[4];
  chunk(c, 2, 4);
  b.put(1, c, 4);
  TEST_ASSERT_EQUAL_UINT32(0, b.contiguousBytes());
  uint16_t miss[4];
  TEST_ASSERT_EQUAL(1, b.missing(2, miss, 4));
  TEST_ASSERT_EQUAL_UINT16(0, miss[0]);
  chunk(c, 1, 4);
  b.put(0, c, 4);
  TEST_ASSERT_EQUAL_UINT32(8, b.contiguousBytes());
  chunk(c, 3, 2);
  b.put(2, c, 2);
  TEST_ASSERT_TRUE(b.complete());
  int16_t out[8];
  TEST_ASSERT_EQUAL_UINT32(5, b.read(out, 8));
  TEST_ASSERT_TRUE(b.finished());
  TEST_ASSERT_EQUAL_HEX16(0x0101, (uint16_t)out[0]);
  TEST_ASSERT_EQUAL_HEX16(0x0202, (uint16_t)out[2]);
  TEST_ASSERT_EQUAL_HEX16(0x0303, (uint16_t)out[4]);
}

static void test_ready_to_start_needs_preroll_or_the_whole_reply(void)
{
  WbPlayBuffer b;
  b.begin(mem, sizeof(mem), 10, 4);
  uint8_t c[4];
  chunk(c, 1, 4);
  b.put(0, c, 4);
  TEST_ASSERT_FALSE(b.readyToStart(8));
  b.put(1, c, 4);
  TEST_ASSERT_TRUE(b.readyToStart(8));

  WbPlayBuffer s; // a reply shorter than the preroll starts once it's all here
  s.begin(mem, sizeof(mem), 4, 4);
  s.put(0, c, 4);
  TEST_ASSERT_TRUE(s.readyToStart(1000));
}

static void test_rejects_bad_chunks_and_oversized_replies(void)
{
  WbPlayBuffer b;
  TEST_ASSERT_FALSE(b.begin(mem, 8, 10, 4));
  b.begin(mem, sizeof(mem), 10, 4);
  uint8_t c[4] = {0};
  TEST_ASSERT_FALSE(b.put(3, c, 4)); // no chunk 3
  TEST_ASSERT_FALSE(b.put(2, c, 4)); // last chunk is only 2 bytes
  TEST_ASSERT_FALSE(b.put(0, c, 3));
}

static void test_a_duplicate_chunk_is_harmless(void)
{
  WbPlayBuffer b;
  b.begin(mem, sizeof(mem), 8, 4);
  uint8_t c[4];
  chunk(c, 1, 4);
  b.put(0, c, 4);
  b.put(0, c, 4);
  TEST_ASSERT_EQUAL_UINT32(4, b.contiguousBytes());
}

// ── listening chime ──────────────────────────────────────────────────────────

static int16_t chime[16000];

static int rising_crossings(const int16_t *s, size_t n)
{
  int c = 0;
  for (size_t i = 1; i < n; i++)
    if (s[i - 1] < 0 && s[i] >= 0) c++;
  return c;
}

static void test_chime_is_short_and_fits(void)
{
  TEST_ASSERT_EQUAL_UINT32(16000 * WB_CHIME_MS / 1000, wb_listen_chime(chime, 16000, 16000));
  TEST_ASSERT_EQUAL_UINT32(100, wb_listen_chime(chime, 100, 16000));
}

static void test_chime_rises_from_the_first_note_to_the_second(void)
{
  size_t n = wb_listen_chime(chime, 16000, 16000), half = n / 2;
  // crossings per second of each half ~ its pitch
  float first = rising_crossings(chime, half) * 16000.0f / half;
  float second = rising_crossings(chime + half, n - half) * 16000.0f / (n - half);
  TEST_ASSERT_FLOAT_WITHIN(60.0f, 880.0f, first);
  TEST_ASSERT_FLOAT_WITHIN(60.0f, 1320.0f, second);
}

static void test_chime_starts_and_ends_silent_without_clipping(void)
{
  size_t n = wb_listen_chime(chime, 16000, 16000);
  int peak = 0;
  for (size_t i = 0; i < n; i++) peak = abs(chime[i]) > peak ? abs(chime[i]) : peak;
  TEST_ASSERT_TRUE(abs(chime[0]) < 500 && abs(chime[n - 1]) < 500); // no click at either edge
  TEST_ASSERT_TRUE(peak > 12000 && peak < 30000);
}

// ── wake pre-roll ────────────────────────────────────────────────────────────

static void test_preroll_holds_everything_until_full(void)
{
  uint8_t ring[8], out[8];
  WbPreroll p;
  p.begin(ring, sizeof(ring));
  TEST_ASSERT_EQUAL_UINT32(0, p.copyOut(out));
  const uint8_t a[] = {1, 2, 3};
  p.push(a, 3);
  TEST_ASSERT_EQUAL_UINT32(3, p.copyOut(out));
  TEST_ASSERT_EQUAL_UINT8_ARRAY(a, out, 3);
}

static void test_preroll_keeps_the_newest_bytes_in_order_after_wrapping(void)
{
  uint8_t ring[8], out[8];
  WbPreroll p;
  p.begin(ring, sizeof(ring));
  for (uint8_t i = 0; i < 13; i++) p.push(&i, 1);
  const uint8_t want[] = {5, 6, 7, 8, 9, 10, 11, 12};
  TEST_ASSERT_EQUAL_UINT32(8, p.copyOut(out));
  TEST_ASSERT_EQUAL_UINT8_ARRAY(want, out, 8);
}

static void test_preroll_push_larger_than_the_ring_keeps_its_tail(void)
{
  uint8_t ring[4], out[4];
  WbPreroll p;
  p.begin(ring, sizeof(ring));
  const uint8_t a[] = {1, 2, 3, 4, 5, 6};
  p.push(a, 6);
  const uint8_t want[] = {3, 4, 5, 6};
  TEST_ASSERT_EQUAL_UINT32(4, p.copyOut(out));
  TEST_ASSERT_EQUAL_UINT8_ARRAY(want, out, 4);
  p.clear();
  TEST_ASSERT_EQUAL_UINT32(0, p.copyOut(out));
}

int main(int, char **)
{
  UNITY_BEGIN();
  RUN_TEST(test_speech_then_silence_ends_the_utterance);
  RUN_TEST(test_a_pause_shorter_than_the_silence_window_does_not_end_it);
  RUN_TEST(test_nothing_said_cancels);
  RUN_TEST(test_the_room_noise_floor_sets_the_threshold);
  RUN_TEST(test_loud_noise_does_not_drag_the_floor_up_quickly);
  RUN_TEST(test_utterance_is_capped);
  RUN_TEST(test_second_tap_ends_early);
  RUN_TEST(test_plays_in_order_as_chunks_arrive);
  RUN_TEST(test_an_out_of_order_chunk_waits_for_the_gap);
  RUN_TEST(test_ready_to_start_needs_preroll_or_the_whole_reply);
  RUN_TEST(test_rejects_bad_chunks_and_oversized_replies);
  RUN_TEST(test_a_duplicate_chunk_is_harmless);
  RUN_TEST(test_chime_is_short_and_fits);
  RUN_TEST(test_chime_rises_from_the_first_note_to_the_second);
  RUN_TEST(test_chime_starts_and_ends_silent_without_clipping);
  RUN_TEST(test_preroll_holds_everything_until_full);
  RUN_TEST(test_preroll_keeps_the_newest_bytes_in_order_after_wrapping);
  RUN_TEST(test_preroll_push_larger_than_the_ring_keeps_its_tail);
  return UNITY_END();
}
