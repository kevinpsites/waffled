// Unit tests for wb_mic.h — the voice lab's serial wire format and level meter.
//
// Run with `pio test -e native_test -f test_mic`.
//
// GOLDEN_FRAME is also decoded by tools/audio/test_mic_capture.py, so a change
// to the wire format has to change both tests together.
#include <unity.h>

#include <math.h>
#include <string.h>

#include "wb_mic.h"

void setUp(void) {}
void tearDown(void) {}

static const uint8_t GOLDEN_FRAME[] = {0x57, 0x42, 0x4D, 0x43, 0x02, 0x02, 0x01, 0x02,
                                       0x00, 0xAA, 0xBB, 0x00, 0xB0, 0x09, 0xD8};

static void test_crc32_matches_the_standard_check_value(void)
{
  const char *check = "123456789";
  TEST_ASSERT_EQUAL_HEX32(0xCBF43926, wb_mic_crc32((const uint8_t *)check, strlen(check)));
}

static void test_frame_encodes_to_the_golden_bytes(void)
{
  const uint8_t payload[] = {0xAA, 0xBB};
  uint8_t out[32];
  size_t n = wb_mic_frame_encode(WB_MIC_FRAME_PCM, 0x0102, payload, sizeof(payload), out);
  TEST_ASSERT_EQUAL_UINT32(sizeof(GOLDEN_FRAME), n);
  TEST_ASSERT_EQUAL_HEX8_ARRAY(GOLDEN_FRAME, out, sizeof(GOLDEN_FRAME));
}

static void test_empty_frame_is_just_the_overhead(void)
{
  uint8_t out[32];
  size_t n = wb_mic_frame_encode(WB_MIC_FRAME_END, 7, nullptr, 0, out);
  TEST_ASSERT_EQUAL_UINT32(WB_MIC_FRAME_OVERHEAD, n);
  TEST_ASSERT_EQUAL_HEX32(wb_mic_crc32(out + 4, 5),
                          (uint32_t)out[9] | (uint32_t)out[10] << 8 | (uint32_t)out[11] << 16 |
                              (uint32_t)out[12] << 24);
}

static void test_chunk_count_rounds_up(void)
{
  TEST_ASSERT_EQUAL_UINT16(0, wb_mic_chunk_count(0, 1024));
  TEST_ASSERT_EQUAL_UINT16(1, wb_mic_chunk_count(1024, 1024));
  TEST_ASSERT_EQUAL_UINT16(3, wb_mic_chunk_count(2050, 1024));
}

static void test_info_payload_layout(void)
{
  const uint8_t expected[] = {0x80, 0x3E, 0x00, 0x00, 0x02, 0x08, 0x00, 0x00, 0x00, 0x04, 0x03, 0x00};
  uint8_t out[WB_MIC_INFO_BYTES];
  TEST_ASSERT_EQUAL_UINT32(WB_MIC_INFO_BYTES, wb_mic_info_payload(16000, 2050, 1024, out));
  TEST_ASSERT_EQUAL_HEX8_ARRAY(expected, out, sizeof(expected));
}

static void test_dbfs_of_full_scale_is_zero(void)
{
  int16_t s[64];
  for (int i = 0; i < 64; i++) s[i] = (i & 1) ? 32767 : -32767;
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 0.0f, wb_mic_dbfs(s, 64));
}

static void test_dbfs_of_half_scale_is_minus_six(void)
{
  int16_t s[64];
  for (int i = 0; i < 64; i++) s[i] = (i & 1) ? 16384 : -16384;
  TEST_ASSERT_FLOAT_WITHIN(0.05f, -6.02f, wb_mic_dbfs(s, 64));
}

static void test_dbfs_of_silence_is_the_floor(void)
{
  int16_t s[64] = {0};
  TEST_ASSERT_EQUAL_FLOAT(WB_MIC_DBFS_FLOOR, wb_mic_dbfs(s, 64));
  TEST_ASSERT_EQUAL_FLOAT(WB_MIC_DBFS_FLOOR, wb_mic_dbfs(s, 0));
}

static void test_peak_handles_the_most_negative_sample(void)
{
  int16_t s[] = {100, -32768, 2000};
  TEST_ASSERT_EQUAL_INT16(32767, wb_mic_peak(s, 3));
  int16_t t[] = {100, -2500, 2000};
  TEST_ASSERT_EQUAL_INT16(2500, wb_mic_peak(t, 3));
}

static WbFrameParser::Event feed_all(WbFrameParser &p, const uint8_t *data, size_t n, int *frames, int *lines)
{
  WbFrameParser::Event last = WbFrameParser::None;
  for (size_t i = 0; i < n; i++)
  {
    WbFrameParser::Event e = p.feed(data[i]);
    if (e == WbFrameParser::Frame) (*frames)++;
    if (e == WbFrameParser::Line) (*lines)++;
    if (e != WbFrameParser::None) last = e;
  }
  return last;
}

static void test_parser_reads_the_golden_frame(void)
{
  WbFrameParser p;
  int frames = 0, lines = 0;
  TEST_ASSERT_EQUAL(WbFrameParser::Frame, feed_all(p, GOLDEN_FRAME, sizeof(GOLDEN_FRAME), &frames, &lines));
  TEST_ASSERT_EQUAL(1, frames);
  TEST_ASSERT_EQUAL_UINT8(WB_MIC_FRAME_PCM, p.type());
  TEST_ASSERT_EQUAL_UINT16(0x0102, p.seq());
  TEST_ASSERT_EQUAL_UINT16(2, p.len());
  TEST_ASSERT_EQUAL_HEX8(0xAA, p.payload()[0]);
  TEST_ASSERT_EQUAL_HEX8(0xBB, p.payload()[1]);
}

static void test_parser_splits_command_lines_around_frames(void)
{
  WbFrameParser p;
  const char *before = "P\r\nS12\n";
  int frames = 0, lines = 0;
  feed_all(p, (const uint8_t *)before, 3, &frames, &lines);
  TEST_ASSERT_EQUAL(1, lines);
  TEST_ASSERT_EQUAL_STRING("P", p.line());
  feed_all(p, (const uint8_t *)before + 3, strlen(before) - 3, &frames, &lines);
  TEST_ASSERT_EQUAL(2, lines);
  TEST_ASSERT_EQUAL_STRING("S12", p.line());
  feed_all(p, GOLDEN_FRAME, sizeof(GOLDEN_FRAME), &frames, &lines);
  feed_all(p, (const uint8_t *)"R5\n", 3, &frames, &lines);
  TEST_ASSERT_EQUAL(1, frames);
  TEST_ASSERT_EQUAL(3, lines);
  TEST_ASSERT_EQUAL_STRING("R5", p.line());
}

static void test_parser_drops_a_corrupt_frame_and_recovers(void)
{
  uint8_t bad[sizeof(GOLDEN_FRAME)];
  memcpy(bad, GOLDEN_FRAME, sizeof(bad));
  bad[9] ^= 0xFF;
  WbFrameParser p;
  int frames = 0, lines = 0;
  feed_all(p, bad, sizeof(bad), &frames, &lines);
  TEST_ASSERT_EQUAL(0, frames);
  TEST_ASSERT_EQUAL_UINT32(1, p.crcErrors());
  feed_all(p, GOLDEN_FRAME, sizeof(GOLDEN_FRAME), &frames, &lines);
  TEST_ASSERT_EQUAL(1, frames);
}

static void test_parser_rejects_an_oversized_length_and_resyncs(void)
{
  const uint8_t huge[] = {'W', 'B', 'M', 'C', 0x06, 0x00, 0x00, 0xFF, 0xFF};
  WbFrameParser p;
  int frames = 0, lines = 0;
  feed_all(p, huge, sizeof(huge), &frames, &lines);
  feed_all(p, GOLDEN_FRAME, sizeof(GOLDEN_FRAME), &frames, &lines);
  TEST_ASSERT_EQUAL(1, frames);
}

static void test_parser_survives_a_long_line_without_overflow(void)
{
  WbFrameParser p;
  int frames = 0, lines = 0;
  for (int i = 0; i < 500; i++)
  {
    uint8_t c = 'x';
    feed_all(p, &c, 1, &frames, &lines);
  }
  feed_all(p, (const uint8_t *)"\n", 1, &frames, &lines);
  TEST_ASSERT_EQUAL(1, lines);
  TEST_ASSERT_TRUE(strlen(p.line()) < 64);
}

static void test_info_payload_round_trips(void)
{
  uint8_t buf[WB_MIC_INFO_BYTES];
  wb_mic_info_payload(16000, 2050, 1024, buf);
  uint32_t rate = 0, total = 0;
  uint16_t chunk = 0, count = 0;
  TEST_ASSERT_TRUE(wb_mic_info_parse(buf, sizeof(buf), &rate, &total, &chunk, &count));
  TEST_ASSERT_EQUAL_UINT32(16000, rate);
  TEST_ASSERT_EQUAL_UINT32(2050, total);
  TEST_ASSERT_EQUAL_UINT16(1024, chunk);
  TEST_ASSERT_EQUAL_UINT16(3, count);
  TEST_ASSERT_FALSE(wb_mic_info_parse(buf, 11, &rate, &total, &chunk, &count));
}

int main(int, char **)
{
  UNITY_BEGIN();
  RUN_TEST(test_parser_reads_the_golden_frame);
  RUN_TEST(test_parser_splits_command_lines_around_frames);
  RUN_TEST(test_parser_drops_a_corrupt_frame_and_recovers);
  RUN_TEST(test_parser_rejects_an_oversized_length_and_resyncs);
  RUN_TEST(test_parser_survives_a_long_line_without_overflow);
  RUN_TEST(test_info_payload_round_trips);
  RUN_TEST(test_crc32_matches_the_standard_check_value);
  RUN_TEST(test_frame_encodes_to_the_golden_bytes);
  RUN_TEST(test_empty_frame_is_just_the_overhead);
  RUN_TEST(test_chunk_count_rounds_up);
  RUN_TEST(test_info_payload_layout);
  RUN_TEST(test_dbfs_of_full_scale_is_zero);
  RUN_TEST(test_dbfs_of_half_scale_is_minus_six);
  RUN_TEST(test_dbfs_of_silence_is_the_floor);
  RUN_TEST(test_peak_handles_the_most_negative_sample);
  return UNITY_END();
}
