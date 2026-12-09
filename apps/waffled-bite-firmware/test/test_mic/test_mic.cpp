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

int main(int, char **)
{
  UNITY_BEGIN();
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
