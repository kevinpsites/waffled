// Unit tests for the native wb_store backend: a write that cannot be persisted must
// say so, or a pairing secret is lost silently at the next reboot.
//
// Run with `pio test -e native_test`.
#include <unity.h>

#include <stdlib.h>
#include <string.h>
#include <string>
#include <sys/stat.h>
#include <unistd.h>

#include "wb_store.h"

static char s_origDir[1024];
static char s_tmpDir[] = "/tmp/wb_store_test_XXXXXX";

void setUp(void)
{
  getcwd(s_origDir, sizeof s_origDir);
  strcpy(s_tmpDir, "/tmp/wb_store_test_XXXXXX");
  mkdtemp(s_tmpDir);
  chdir(s_tmpDir);
}

void tearDown(void)
{
  chmod(s_tmpDir, 0700);
  unlink(".wb_pairing.json");
  chdir(s_origDir);
  rmdir(s_tmpDir);
}

static void test_set_then_get_round_trips(void)
{
  TEST_ASSERT_TRUE(wb_store_set("deviceSecret", "s3cret"));
  TEST_ASSERT_EQUAL_STRING("s3cret", wb_store_get("deviceSecret").c_str());
}

static void test_set_reports_a_write_that_did_not_persist(void)
{
  chmod(s_tmpDir, 0500); // the store file cannot be created here
  TEST_ASSERT_FALSE(wb_store_set("deviceSecret", "s3cret"));
}

static void test_clear_removes_the_key(void)
{
  TEST_ASSERT_TRUE(wb_store_set("deviceSecret", "s3cret"));
  TEST_ASSERT_TRUE(wb_store_clear("deviceSecret"));
  TEST_ASSERT_EQUAL_STRING("", wb_store_get("deviceSecret").c_str());
}

static void test_clear_reports_a_write_that_did_not_persist(void)
{
  TEST_ASSERT_TRUE(wb_store_set("deviceSecret", "s3cret"));
  chmod(".wb_pairing.json", 0400);
  TEST_ASSERT_FALSE(wb_store_clear("deviceSecret"));
  chmod(".wb_pairing.json", 0600);
}

int main(int, char **)
{
  UNITY_BEGIN();
  RUN_TEST(test_set_then_get_round_trips);
  RUN_TEST(test_set_reports_a_write_that_did_not_persist);
  RUN_TEST(test_clear_removes_the_key);
  RUN_TEST(test_clear_reports_a_write_that_did_not_persist);
  return UNITY_END();
}
