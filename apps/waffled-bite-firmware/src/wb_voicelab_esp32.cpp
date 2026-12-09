// Voice lab (env:esp32-p4-voicelab): push-to-talk Janet over the USB cable.
// No WiFi, no Waffled UI; main.cpp compiles out under WB_VOICELAB.
//
// A turn: tap -> record until you go quiet (WbPtt) -> send the clip as CRC'd
// frames -> tools/voice/janet_bridge.py transcribes it, asks Hermes, speaks the
// answer -> reply text and audio frames come back -> WbPlayBuffer plays them on
// the speaker. Corrupt chunks are re-requested in both directions ("S<n>" from
// the laptop, "WB: resend <n>" from the board): this CH340 link drops bytes.
//
// Mic: V1.0 board's PDM mic (CLK IO24, DATA IO26) on I2S0, per Elecrow's
// Lesson11. Speaker: I2S1, as in Elecrow's playback example, so both can run.
#if defined(ARDUINO) && defined(WB_VOICELAB)

#include <Arduino.h>
#include <TAMC_GT911.h>
#include <Wire.h>
#include <stdio.h>
#include <string.h>

#include "driver/i2s_pdm.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "freertos/semphr.h"
#include "lgfx_device.h"
#include "wb_audio_pins.h"
#include "wb_mic.h"
#include "wb_voice.h"

#ifndef WB_VOICELAB_BAUD
#define WB_VOICELAB_BAUD 921600
#endif

static LGFX lcd;
static TAMC_GT911 ts(WB_TOUCH_SDA, WB_TOUCH_SCL, WB_TOUCH_INT, WB_TOUCH_RST, 1024, 600);

static constexpr uint32_t RATE_HZ = 16000;
static constexpr int MAX_SECONDS = 30;
static constexpr size_t PLAY_CAP = 60 * RATE_HZ * 2;
static constexpr size_t PREROLL_BYTES = RATE_HZ; // 0.5 s
static constexpr float PLAY_GAIN = 0.6f;
static constexpr uint32_t REPLY_TIMEOUT_MS = 90000;

// ── mic ─────────────────────────────────────────────────────────────────────

static i2s_chan_handle_t s_rx;
static esp_err_t s_micErr = ESP_FAIL;
static int16_t s_block[512]; // 32 ms
static uint8_t *s_rec;
static size_t s_recLen, s_recTarget;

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

// ── speaker ─────────────────────────────────────────────────────────────────

static i2s_chan_handle_t s_tx;
static uint8_t *s_playMem;
static WbPlayBuffer s_play;
static SemaphoreHandle_t s_playLock;
static volatile bool s_playing, s_stopPlay, s_playDone;

static void write_silence(int blocks)
{
  static int16_t zeros[512] = {0};
  size_t w;
  for (int i = 0; i < blocks; i++) i2s_channel_write(s_tx, zeros, sizeof(zeros), &w, 100);
}

// Amp on only once samples are flowing and off only after silence has gone
// out: toggling the NS4168 mid-waveform pops (see wb_audio_esp32.cpp).
static void player_task(void *)
{
  static int16_t mono[256];
  static int16_t stereo[512];
  for (;;)
  {
    if (!s_playing)
    {
      vTaskDelay(pdMS_TO_TICKS(10));
      continue;
    }
    i2s_channel_enable(s_tx);
    write_silence(2);
    wb_audio_amp(true);
    uint32_t played = 0;
    while (!s_stopPlay)
    {
      xSemaphoreTake(s_playLock, portMAX_DELAY);
      size_t n = s_play.read(mono, 256);
      bool done = s_play.finished();
      xSemaphoreGive(s_playLock);
      if (n == 0)
      {
        if (done) break;
        write_silence(1); // waiting on a resent chunk
        continue;
      }
      for (size_t i = 0; i < n; i++)
      {
        float ramp = played + i < 160 ? (played + i) / 160.0f : 1.0f; // 10 ms fade-in
        int16_t s = (int16_t)(mono[i] * PLAY_GAIN * ramp);
        stereo[2 * i] = stereo[2 * i + 1] = s;
      }
      played += n;
      size_t w;
      i2s_channel_write(s_tx, stereo, n * 4, &w, portMAX_DELAY);
    }
    write_silence(4);
    wb_audio_amp(false);
    i2s_channel_disable(s_tx); // an enabled, starved channel pops continuously
    s_playing = false;
    s_stopPlay = false;
    s_playDone = true;
  }
}

static bool speaker_init()
{
  wb_audio_amp_pin_init();
  wb_audio_amp(false);
  i2s_chan_config_t chan = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_1, I2S_ROLE_MASTER);
  chan.auto_clear = true;
  if (i2s_new_channel(&chan, &s_tx, NULL) != ESP_OK) return false;
  i2s_std_config_t cfg = wb_audio_std_tx_config(RATE_HZ);
  if (i2s_channel_init_std_mode(s_tx, &cfg) != ESP_OK) return false;
  s_playLock = xSemaphoreCreateMutex();
  xTaskCreatePinnedToCore(player_task, "wb_play", 4096, NULL, 5, NULL, 1);
  return true;
}

// ── screen ──────────────────────────────────────────────────────────────────

static constexpr int MX = 48, W = 1024 - 2 * MX;
static constexpr int METER_Y = 118, METER_H = 14;
static constexpr int YOU_Y = 160, JANET_Y = 330;

static uint16_t rgb(uint8_t r, uint8_t g, uint8_t b) { return lcd.color565(r, g, b); }

static void status(const char *text, uint16_t color)
{
  lcd.fillRect(0, 64, 1024, 44, TFT_BLACK);
  lcd.setFont(&fonts::FreeSans18pt7b);
  lcd.setTextColor(color, TFT_BLACK);
  lcd.drawString(text, MX, 68);
}

// Word-wraps `text` into a box; GFX fonts are ASCII, so the bridge sends ASCII.
static void draw_block(const char *label, const char *text, int y, int h, uint16_t color)
{
  lcd.fillRect(0, y, 1024, h, TFT_BLACK);
  lcd.setFont(&fonts::FreeSansBold12pt7b);
  lcd.setTextColor(rgb(140, 140, 140), TFT_BLACK);
  lcd.drawString(label, MX, y);
  lcd.setFont(&fonts::FreeSans18pt7b);
  lcd.setTextColor(color, TFT_BLACK);
  int lineH = lcd.fontHeight() + 4, ly = y + 30;
  char line[160] = "";
  size_t lineLen = 0;
  const char *p = text;
  while (*p && ly + lineH <= y + h)
  {
    const char *e = p;
    while (*e && *e != ' ') e++;
    char word[64];
    size_t wl = (size_t)(e - p) < sizeof(word) - 1 ? (size_t)(e - p) : sizeof(word) - 1;
    memcpy(word, p, wl);
    word[wl] = 0;
    char trial[224];
    snprintf(trial, sizeof(trial), "%s%s%s", line, lineLen ? " " : "", word);
    if (lineLen && lcd.textWidth(trial) > W)
    {
      lcd.drawString(line, MX, ly);
      ly += lineH;
      snprintf(line, sizeof(line), "%s", word);
    }
    else
    {
      snprintf(line, sizeof(line), "%s", trial);
    }
    lineLen = strlen(line);
    p = *e ? e + 1 : e;
  }
  if (lineLen && ly + lineH <= y + h) lcd.drawString(line, MX, ly);
}

static int s_meterW = -1;
static void draw_meter(float db, uint16_t color)
{
  float frac = (db + 90.0f) / 90.0f;
  int w = (int)(frac < 0 ? 0 : frac > 1 ? W : frac * W);
  if (w == s_meterW) return;
  lcd.fillRect(MX, METER_Y, w, METER_H, color);
  lcd.fillRect(MX + w, METER_Y, W - w, METER_H, rgb(30, 30, 30));
  s_meterW = w;
}

static void draw_frame()
{
  lcd.fillScreen(TFT_BLACK);
  lcd.setFont(&fonts::FreeSansBold24pt7b);
  lcd.setTextColor(TFT_WHITE, TFT_BLACK);
  lcd.drawString("Janet", MX, 16);
  lcd.setFont(&fonts::FreeSans12pt7b);
  lcd.setTextColor(rgb(120, 120, 120), TFT_BLACK);
  lcd.drawString("voice lab - push to talk", 230, 34);
}

// ── link ────────────────────────────────────────────────────────────────────

static uint8_t s_frame[WB_MIC_CHUNK_BYTES + WB_MIC_FRAME_OVERHEAD];
static WbFrameParser s_parser;
static volatile uint32_t s_uartFifoOvf, s_uartBufFull;

static void send_frame(uint8_t type, uint16_t seq, const uint8_t *payload, uint16_t len)
{
  Serial.write(s_frame, wb_mic_frame_encode(type, seq, payload, len, s_frame));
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
  uint8_t info[WB_MIC_INFO_BYTES];
  wb_mic_info_payload(RATE_HZ, (uint32_t)s_recLen, WB_MIC_CHUNK_BYTES, info);
  send_frame(WB_MIC_FRAME_INFO, 0, info, sizeof(info));
  uint16_t count = wb_mic_chunk_count((uint32_t)s_recLen, WB_MIC_CHUNK_BYTES);
  for (uint16_t i = 0; i < count; i++) send_chunk(i);
  send_frame(WB_MIC_FRAME_END, 0, nullptr, 0);
  Serial.flush();
}

static void report()
{
  Serial.printf("WB: ready mic=%s psram=%s\n", s_micErr == ESP_OK ? "ok" : esp_err_to_name(s_micErr),
                s_rec && s_playMem ? "ok" : "fail");
}

// ── the turn ────────────────────────────────────────────────────────────────

enum class Turn { Idle, Listening, Capture, Waiting, Replying };
static Turn s_turn = Turn::Idle;
static WbPtt s_ptt;
static uint32_t s_waitSince, s_lastPcmMs, s_lastResendMs;
static uint16_t s_highestSeq;
static bool s_wasTouched;

static bool s_stream; // live mic frames to the laptop while idle, for its wake word

// msg nullptr: the usual prompt.
static void go_idle(const char *msg)
{
  s_turn = Turn::Idle;
  s_ptt.reset();
  if (!msg) msg = s_stream ? "Say the wake word, or tap to talk" : "Tap anywhere to talk to Janet";
  status(msg, rgb(120, 220, 120));
}

static void begin_recording(Turn t, uint32_t target)
{
  s_recLen = 0;
  s_recTarget = target;
  s_turn = t;
}

static constexpr size_t PREROLL_REC_BYTES = RATE_HZ * 2; // 1 s before the wake word fired
static WbPreroll s_preroll;
static uint16_t s_liveSeq;

static float s_listenMaxDb;
// The mic hears the chime too; endpointing ignores it until this (silence lead-in + chime + echo).
static uint32_t s_chimeUntil;

static void play_chime()
{
  if (s_playing)
  {
    s_stopPlay = true;
    while (s_playing) vTaskDelay(1);
  }
  size_t samples = 0;
  const int16_t *tone = wb_listen_chime(&samples);
  size_t bytes = samples * 2;
  xSemaphoreTake(s_playLock, portMAX_DELAY);
  bool ok = s_play.begin(s_playMem, PLAY_CAP, (uint32_t)bytes, 1024);
  for (uint16_t i = 0; ok && i < s_play.chunkCount(); i++)
  {
    size_t off = (size_t)i * 1024;
    s_play.put(i, (const uint8_t *)tone + off, (uint16_t)(bytes - off < 1024 ? bytes - off : 1024));
  }
  xSemaphoreGive(s_playLock);
  if (!ok) return;
  s_playDone = false;
  s_playing = true;
  s_chimeUntil = millis() + wb_listen_chime_ms() + 230;
}

static void start_listening(bool woken = false)
{
  play_chime();
  s_ptt.start(millis());
  s_listenMaxDb = WB_MIC_DBFS_FLOOR;
  begin_recording(Turn::Listening, (size_t)MAX_SECONDS * RATE_HZ * 2);
  if (woken) s_recLen = s_preroll.copyOut(s_rec);
  s_preroll.clear();
  status(woken ? "Yes? Listening..." : "Listening... (tap to stop)", rgb(230, 70, 60));
}

// Tuning data for WbPtt's thresholds, one line per turn.
static void report_listen(const char *outcome)
{
  Serial.printf("WB: listened %s ms=%u floor=%.0f max=%.0f\n", outcome, (unsigned)(s_recLen / (RATE_HZ * 2 / 1000)),
                s_ptt.noiseFloorDb(), s_listenMaxDb);
}

static void handle_line(const char *cmd)
{
  int n = atoi(cmd + 1);
  if (cmd[0] == 'P') report();
  else if (cmd[0] == 'T' && s_turn == Turn::Idle && s_rec && s_micErr == ESP_OK) start_listening(); // as a tap
  else if (cmd[0] == 'W' && s_turn == Turn::Idle && s_rec && s_micErr == ESP_OK)
  {
    Serial.printf("WB: woke\n");
    start_listening(true);
  }
  else if (cmd[0] == 'B' && n >= 115200) // link speed; the laptop switches right after sending this
  {
    Serial.flush();
    Serial.updateBaudRate((unsigned long)n);
  }
  else if (cmd[0] == 'L')
  {
    s_stream = n != 0;
    if (s_turn == Turn::Idle) go_idle(nullptr);
  }
  else if (cmd[0] == 'S' && n >= 0) send_chunk((uint16_t)n);
  else if (cmd[0] == 'R' && s_turn == Turn::Idle && s_rec && s_micErr == ESP_OK)
  {
    if (n < 1) n = 1;
    if (n > MAX_SECONDS) n = MAX_SECONDS;
    Serial.printf("WB: recording %ds\n", n);
    begin_recording(Turn::Capture, (size_t)n * RATE_HZ * 2);
    status("Recording for the Mac...", rgb(230, 70, 60));
  }
}

static void handle_frame()
{
  const uint8_t *p = s_parser.payload();
  uint16_t len = s_parser.len();
  switch (s_parser.type())
  {
  case WB_FRAME_TEXT:
  {
    static char text[WB_FRAME_MAX_PAYLOAD + 1];
    memcpy(text, p, len);
    text[len] = 0;
    if (s_parser.seq() == WB_TEXT_YOU) draw_block("YOU", text, YOU_Y, 160, TFT_WHITE);
    else if (s_parser.seq() == WB_TEXT_JANET) draw_block("JANET", text, JANET_Y, 260, rgb(150, 200, 255));
    else status(text, rgb(230, 200, 60));
    break;
  }
  case WB_FRAME_PLAY_INFO:
  {
    uint32_t rate, total;
    uint16_t chunk, count;
    if (!wb_mic_info_parse(p, len, &rate, &total, &chunk, &count) || rate != RATE_HZ) break;
    if (s_playing) s_stopPlay = true;
    while (s_playing) vTaskDelay(1);
    xSemaphoreTake(s_playLock, portMAX_DELAY);
    bool ok = s_play.begin(s_playMem, PLAY_CAP, total, chunk);
    xSemaphoreGive(s_playLock);
    if (!ok) break;
    s_playDone = false;
    s_turn = Turn::Replying;
    s_highestSeq = 0;
    s_lastPcmMs = s_lastResendMs = millis();
    status("Janet is answering", rgb(150, 200, 255));
    break;
  }
  case WB_FRAME_PLAY_PCM:
  {
    if (s_turn != Turn::Replying) break;
    xSemaphoreTake(s_playLock, portMAX_DELAY);
    s_play.put(s_parser.seq(), p, len);
    bool ready = s_play.readyToStart(PREROLL_BYTES);
    xSemaphoreGive(s_playLock);
    if (s_parser.seq() > s_highestSeq) s_highestSeq = s_parser.seq();
    s_lastPcmMs = millis();
    if (ready && !s_playing) s_playing = true;
    break;
  }
  }
}

// Bulk reads: a per-byte Serial.read() costs a lock and a driver call each, too
// slow for a 921600-baud reply, and the RX buffer overflows.
static void poll_serial()
{
  static uint8_t buf[4096];
  size_t n;
  while ((n = Serial.available()) > 0)
  {
    n = Serial.read(buf, n < sizeof(buf) ? n : sizeof(buf));
    for (size_t i = 0; i < n; i++)
    {
      WbFrameParser::Event e = s_parser.feed(buf[i]);
      if (e == WbFrameParser::Line) handle_line(s_parser.line());
      else if (e == WbFrameParser::Frame) handle_frame();
    }
  }
}

// Ask again for chunks that skipped a beat. Gaps behind the newest chunk are
// requested as soon as they show up; trailing ones once the stream goes quiet.
static void request_missing(uint32_t now)
{
  if (s_turn != Turn::Replying || now - s_lastResendMs < 150) return;
  xSemaphoreTake(s_playLock, portMAX_DELAY);
  bool complete = s_play.complete();
  uint16_t upTo = now - s_lastPcmMs > 300 ? s_play.chunkCount() : s_highestSeq;
  uint16_t miss[8];
  int n = complete ? 0 : s_play.missing(upTo, miss, 8);
  xSemaphoreGive(s_playLock);
  for (int i = 0; i < n; i++) Serial.printf("WB: resend %u\n", miss[i]);
  if (n) s_lastResendMs = now;
}

static bool tapped()
{
  ts.read();
  bool down = ts.isTouched;
  bool tap = down && !s_wasTouched;
  s_wasTouched = down;
  return tap;
}

void setup()
{
  Serial.setRxBufferSize(32768); // must precede begin(); the default 256 B overflows on audio
  Serial.setTxBufferSize(8192);
  Serial.begin(WB_VOICELAB_BAUD);
  Serial.onReceiveError([](hardwareSerial_error_t e) {
    if (e == UART_FIFO_OVF_ERROR) s_uartFifoOvf++;
    else if (e == UART_BUFFER_FULL_ERROR) s_uartBufFull++;
  });
  esp_log_level_set("*", ESP_LOG_WARN); // the console shares the UART with the frames
  pinMode(WB_BACKLIGHT_PIN, OUTPUT);
  digitalWrite(WB_BACKLIGHT_PIN, HIGH);
  Wire.begin(WB_TOUCH_SDA, WB_TOUCH_SCL);
  lcd.init();
  ts.begin();
  ts.setRotation(ROTATION_NORMAL);
  draw_frame();

  s_rec = (uint8_t *)heap_caps_malloc((size_t)MAX_SECONDS * RATE_HZ * 2, MALLOC_CAP_SPIRAM);
  s_playMem = (uint8_t *)heap_caps_malloc(PLAY_CAP, MALLOC_CAP_SPIRAM);
  s_preroll.begin((uint8_t *)heap_caps_malloc(PREROLL_REC_BYTES, MALLOC_CAP_SPIRAM), PREROLL_REC_BYTES);
  s_micErr = mic_init();
  bool spk = speaker_init();
  if (s_micErr != ESP_OK) status("Mic init failed (PDM on IO24/IO26)", rgb(230, 70, 60));
  else if (!s_rec || !s_playMem) status("PSRAM allocation failed", rgb(230, 70, 60));
  else if (!spk) status("Speaker init failed", rgb(230, 70, 60));
  else go_idle(nullptr);
  report();
}

void loop()
{
  uint32_t now = millis();
  bool tap = tapped();
  size_t got = 0;
  bool haveBlock = s_micErr == ESP_OK && i2s_channel_read(s_rx, s_block, sizeof(s_block), &got, 100) == ESP_OK && got;
  float db = haveBlock ? wb_mic_dbfs(s_block, got / 2) : WB_MIC_DBFS_FLOOR;

  if ((s_turn == Turn::Listening || s_turn == Turn::Capture) && haveBlock)
  {
    size_t take = s_recTarget - s_recLen < got ? s_recTarget - s_recLen : got;
    memcpy(s_rec + s_recLen, s_block, take);
    s_recLen += take;
  }

  switch (s_turn)
  {
  case Turn::Idle:
    if (haveBlock)
    {
      s_ptt.idleLevel(db);
      s_preroll.push((const uint8_t *)s_block, got);
      // Small frames: this link corrupts ~1 byte in 10k and a bad frame is dropped whole,
      // so 256 B frames lose a quarter of the audio 1 KB frames would.
      for (size_t off = 0; s_stream && off < got; off += 256)
        send_frame(WB_FRAME_LIVE, s_liveSeq++, (const uint8_t *)s_block + off, (uint16_t)(got - off < 256 ? got - off : 256));
    }
    draw_meter(db, rgb(60, 120, 80));
    if (tap && s_rec) start_listening();
    break;
  case Turn::Listening:
  {
    draw_meter(db, rgb(230, 70, 60));
    if (tap) s_ptt.tap(now);
    bool heard = haveBlock && (int32_t)(now - s_chimeUntil) >= 0;
    if (heard && db > s_listenMaxDb) s_listenMaxDb = db;
    WbPttState st = heard ? s_ptt.onBlock(db, now) : s_ptt.state();
    if (st == WbPttState::Done)
    {
      report_listen("done");
      status("Thinking...", rgb(230, 200, 60));
      draw_meter(WB_MIC_DBFS_FLOOR, 0);
      send_recording();
      s_turn = Turn::Waiting;
      s_waitSince = millis();
    }
    else if (st == WbPttState::Cancelled)
    {
      report_listen("cancelled");
      go_idle("Didn't hear anything - tap to try again");
    }
    break;
  }
  case Turn::Capture:
    draw_meter(db, rgb(230, 70, 60));
    if (s_recLen >= s_recTarget)
    {
      send_recording();
      go_idle(nullptr);
    }
    break;
  case Turn::Waiting:
    if (now - s_waitSince > REPLY_TIMEOUT_MS) go_idle("No answer from the Mac - tap to try again");
    break;
  case Turn::Replying:
    if (tap && s_playing) s_stopPlay = true;
    if (!s_playing && !s_playDone && now - s_lastPcmMs > 10000) go_idle("Janet's answer got lost - tap to try again");
    if (s_playDone)
    {
      s_playDone = false;
      Serial.printf("WB: played crc=%u fifo_ovf=%u buf_full=%u\n", (unsigned)s_parser.crcErrors(),
                    (unsigned)s_uartFifoOvf, (unsigned)s_uartBufFull);
      go_idle(nullptr);
    }
    break;
  }

  poll_serial();
  request_missing(millis()); // not `now`: poll_serial just stamped s_lastPcmMs later than it
}

#endif
