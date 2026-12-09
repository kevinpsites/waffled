// Voice lab (env:esp32-p4-voicelab): standalone mic bring-up firmware — no WiFi,
// no Waffled UI; main.cpp compiles out under WB_VOICELAB. Shows a live level
// meter, and on a serial "R<secs>" records into PSRAM and sends the clip to
// tools/audio/mic_capture.py ("S<seq>" resends one chunk). Recording first and
// sending after is deliberate: this board's CH340 link is only reliable at
// 115200 baud, a third of what live 16 kHz audio needs.
//
// Mic wiring per Elecrow's V1.0 example (Lesson11 bsp_mic.c): PDM, CLK IO24,
// DATA IO26, left slot, I2S0.
#if defined(ARDUINO) && defined(WB_VOICELAB)

#include <Arduino.h>
#include <stdio.h>
#include <string.h>

#include "driver/i2s_pdm.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "lgfx_device.h"
#include "wb_mic.h"

static LGFX lcd;
static i2s_chan_handle_t s_rx;
static esp_err_t s_micErr = ESP_FAIL;

static constexpr uint32_t RATE_HZ = 16000;
static constexpr int MAX_SECONDS = 30;
static constexpr int METER_X = 62, METER_Y = 250, METER_W = 900, METER_H = 80;
static constexpr float METER_MIN_DB = -90.0f;

enum class Mode { Idle, Recording };
static Mode s_mode = Mode::Idle;

static int16_t s_block[512]; // 32 ms at 16 kHz
static uint8_t *s_rec;       // PSRAM, MAX_SECONDS long
static size_t s_recLen, s_recTarget;
static uint8_t s_frame[WB_MIC_CHUNK_BYTES + WB_MIC_FRAME_OVERHEAD];
static char s_cmd[16];
static size_t s_cmdLen;

static float s_holdDb = WB_MIC_DBFS_FLOOR;
static uint32_t s_holdAt, s_textAt;
static int s_drawnW = -1;

static uint16_t rgb(uint8_t r, uint8_t g, uint8_t b) { return lcd.color565(r, g, b); }

static esp_err_t mic_init()
{
  i2s_chan_config_t chan = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  esp_err_t err = i2s_new_channel(&chan, NULL, &s_rx);
  if (err != ESP_OK) return err;

  i2s_pdm_rx_config_t cfg = {};
  cfg.clk_cfg = I2S_PDM_RX_CLK_DEFAULT_CONFIG(RATE_HZ);
  cfg.slot_cfg = I2S_PDM_RX_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO);
  cfg.slot_cfg.slot_mask = I2S_PDM_SLOT_LEFT;
  cfg.gpio_cfg.clk = GPIO_NUM_24;
  cfg.gpio_cfg.din = GPIO_NUM_26;
  err = i2s_channel_init_pdm_rx_mode(s_rx, &cfg);
  if (err != ESP_OK) return err;
  return i2s_channel_enable(s_rx);
}

static void status(const char *text, uint16_t color)
{
  lcd.fillRect(0, 430, 1024, 40, rgb(0, 0, 0));
  lcd.setTextSize(3);
  lcd.setTextColor(color, rgb(0, 0, 0));
  lcd.drawString(text, METER_X, 430);
}

static void draw_static()
{
  lcd.fillScreen(rgb(0, 0, 0));
  lcd.setTextColor(rgb(255, 255, 255), rgb(0, 0, 0));
  lcd.setTextSize(4);
  lcd.drawString("Waffled voice lab - mic check", METER_X, 40);
  lcd.setTextSize(2);
  lcd.setTextColor(rgb(170, 170, 170), rgb(0, 0, 0));
  lcd.drawString("Talk to the board and watch the meter. To record a clip from the Mac:", METER_X, 120);
  lcd.drawString("  ~/.platformio/penv/bin/python tools/audio/mic_capture.py", METER_X, 150);
  lcd.drawRect(METER_X - 2, METER_Y - 2, METER_W + 4, METER_H + 4, rgb(90, 90, 90));
  status("Listening", rgb(120, 220, 120));
}

static void draw_meter(float db, int16_t peak)
{
  uint32_t now = millis();
  if (db > s_holdDb || now - s_holdAt > 1500) s_holdDb = db, s_holdAt = now;

  float frac = (db - METER_MIN_DB) / -METER_MIN_DB;
  int w = (int)(frac < 0 ? 0 : frac > 1 ? METER_W : frac * METER_W);
  if (w != s_drawnW)
  {
    uint16_t c = db > -6 ? rgb(230, 70, 60) : db > -20 ? rgb(230, 200, 60) : rgb(80, 200, 110);
    lcd.fillRect(METER_X, METER_Y, w, METER_H, c);
    lcd.fillRect(METER_X + w, METER_Y, METER_W - w, METER_H, rgb(25, 25, 25));
    s_drawnW = w;
  }

  if (now - s_textAt > 200)
  {
    s_textAt = now;
    char line[80];
    snprintf(line, sizeof(line), "%6.1f dBFS   hold %6.1f   peak %5d  ", db, s_holdDb, peak);
    lcd.setTextSize(3);
    lcd.setTextColor(rgb(255, 255, 255), rgb(0, 0, 0));
    lcd.drawString(line, METER_X, 350);
  }
}

static void send_frame(uint8_t type, uint16_t seq, const uint8_t *payload, uint16_t len)
{
  size_t n = wb_mic_frame_encode(type, seq, payload, len, s_frame);
  Serial.write(s_frame, n);
}

static void send_chunk(uint16_t seq)
{
  size_t off = (size_t)seq * WB_MIC_CHUNK_BYTES;
  if (off >= s_recLen) return;
  size_t len = s_recLen - off < WB_MIC_CHUNK_BYTES ? s_recLen - off : WB_MIC_CHUNK_BYTES;
  send_frame(WB_MIC_FRAME_PCM, seq, s_rec + off, (uint16_t)len);
}

static void send_recording()
{
  status("Sending to the Mac...", rgb(120, 170, 255));
  uint8_t info[WB_MIC_INFO_BYTES];
  wb_mic_info_payload(RATE_HZ, (uint32_t)s_recLen, WB_MIC_CHUNK_BYTES, info);
  send_frame(WB_MIC_FRAME_INFO, 0, info, sizeof(info));
  uint16_t count = wb_mic_chunk_count((uint32_t)s_recLen, WB_MIC_CHUNK_BYTES);
  for (uint16_t i = 0; i < count; i++) send_chunk(i);
  send_frame(WB_MIC_FRAME_END, 0, nullptr, 0);
  Serial.flush();

  char line[80];
  const int16_t *pcm = (const int16_t *)s_rec;
  snprintf(line, sizeof(line), "Last clip: %.1fs  RMS %.1f dBFS  peak %d", s_recLen / 2.0f / RATE_HZ,
           wb_mic_dbfs(pcm, s_recLen / 2), wb_mic_peak(pcm, s_recLen / 2));
  lcd.setTextSize(2);
  lcd.setTextColor(rgb(170, 170, 170), rgb(0, 0, 0));
  lcd.fillRect(0, 500, 1024, 30, rgb(0, 0, 0));
  lcd.drawString(line, METER_X, 500);
  status("Listening", rgb(120, 220, 120));
}

// Status lines are plain text: mic_capture.py prints any "WB:" line and its
// frame decoder skips them, so they can share the UART with the audio frames.
static void report()
{
  Serial.printf("WB: ready mic=%s psram=%s\n", s_micErr == ESP_OK ? "ok" : esp_err_to_name(s_micErr),
                s_rec ? "ok" : "fail");
}

static void run_command(const char *cmd)
{
  int n = atoi(cmd + 1);
  if (cmd[0] == 'P')
  {
    report();
  }
  else if (cmd[0] == 'R' && (!s_rec || s_micErr != ESP_OK))
  {
    report();
  }
  else if (cmd[0] == 'R')
  {
    if (n < 1) n = 1;
    if (n > MAX_SECONDS) n = MAX_SECONDS;
    Serial.printf("WB: recording %ds\n", n);
    s_recLen = 0;
    s_recTarget = (size_t)n * RATE_HZ * 2;
    s_mode = Mode::Recording;
    char line[40];
    snprintf(line, sizeof(line), "RECORDING %ds - talk now", n);
    status(line, rgb(230, 70, 60));
  }
  else if (cmd[0] == 'S' && n >= 0)
  {
    send_chunk((uint16_t)n);
  }
}

static void poll_serial()
{
  while (Serial.available())
  {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r')
    {
      s_cmd[s_cmdLen] = 0;
      if (s_cmdLen) run_command(s_cmd);
      s_cmdLen = 0;
    }
    else if (s_cmdLen < sizeof(s_cmd) - 1)
    {
      s_cmd[s_cmdLen++] = c;
    }
  }
}

void setup()
{
  Serial.begin(115200);
  esp_log_level_set("*", ESP_LOG_WARN); // the console shares the UART with the frames
  pinMode(WB_BACKLIGHT_PIN, OUTPUT);
  digitalWrite(WB_BACKLIGHT_PIN, HIGH);
  lcd.init();
  draw_static();

  s_rec = (uint8_t *)heap_caps_malloc((size_t)MAX_SECONDS * RATE_HZ * 2, MALLOC_CAP_SPIRAM);
  if (!s_rec) status("PSRAM allocation failed - recording disabled", rgb(230, 70, 60));
  s_micErr = mic_init();
  if (s_micErr != ESP_OK) status("Mic init failed (PDM on IO24/IO26)", rgb(230, 70, 60));
  report();
}

void loop()
{
  size_t got = 0;
  if (s_micErr != ESP_OK || i2s_channel_read(s_rx, s_block, sizeof(s_block), &got, 100) != ESP_OK || got == 0)
  {
    poll_serial();
    return;
  }
  size_t n = got / 2;

  if (s_mode == Mode::Recording)
  {
    size_t take = s_recTarget - s_recLen < got ? s_recTarget - s_recLen : got;
    memcpy(s_rec + s_recLen, s_block, take);
    s_recLen += take;
    if (s_recLen >= s_recTarget)
    {
      s_mode = Mode::Idle;
      send_recording();
    }
  }

  draw_meter(wb_mic_dbfs(s_block, n), wb_mic_peak(s_block, n));
  poll_serial();
}

#endif
