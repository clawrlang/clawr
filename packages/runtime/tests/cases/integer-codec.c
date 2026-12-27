#include "integer_codec.h"
#include <assert.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static void check(const char *decimal, const char *expected) {
  size_t length = strlen(expected);
  Integer *value = Integer¸fromCString(decimal);
  Integer *width = Integer¸fromInt64((int64_t)length);
  Field *bits = encodeUnsignedBinaryInteger(value, width);
  String *actual = Field¸toString(bits);
  assert(actual->length == length && memcmp(actual->data, expected, length) == 0);
  Integer *decoded = decodeUnsignedBinaryInteger(bits);
  String *decodedText = Integer·toStringRC(decoded);
  String *inputText = Integer·toStringRC(value);
  assert(strcmp(decodedText->data, decimal) == 0);
  assert(strcmp(inputText->data, decimal) == 0);
  assert(Integer·toInt64(width) == (int64_t)length);
  releaseRC(value);
  releaseRC(width);
  releaseRC(bits);
  releaseRC(actual);
  releaseRC(decoded);
  releaseRC(decodedText);
  releaseRC(inputText);
}

static void checkPanics(int which) {
  pid_t pid = fork();
  assert(pid >= 0);
  if (!pid) {
    assert(freopen("/dev/null", "w", stderr));
    Integer *value = Integer¸fromInt64(which == 0 ? -1 : which == 1 ? 8 : 0);
    Integer *width = which == 3
                         ? Integer¸fromCString("18446744073709551616")
                         : Integer¸fromInt64(which == 2 ? 0 : which == 4 ? -1 : 3);
    if (which <= 4) {
      encodeUnsignedBinaryInteger(value, width);
    } else {
      const char *lanes = which == 5 ? "" : "0";
      String *text = String¸fromCString(lanes);
      Field *field = Field¸fromString(which == 5 ? FIELD_BINARY : FIELD_TERNARY, text);
      decodeUnsignedBinaryInteger(field);
    }
    _exit(0);
  }
  int status;
  assert(waitpid(pid, &status, 0) == pid);
  assert(WIFEXITED(status) && WEXITSTATUS(status) == 1);
}

static void checkWideSamples(void) {
  const size_t widths[] = {65, 127, 128, 129, 191, 256, 257};
  uint64_t state = UINT64_C(0xD1B54A32D192ED03);
  for (size_t w = 0; w < sizeof(widths) / sizeof(widths[0]); w++) {
    for (size_t sample = 0; sample < 5; sample++) {
      char binary[258], decimal[80];
      unsigned char digits[80] = {0};
      size_t count = 1;
      for (size_t i = 0; i < widths[w]; i++) {
        state = state * UINT64_C(6364136223846793005) + 1;
        unsigned carry = (unsigned)(state >> 63);
        binary[i] = carry ? '1' : '0';
        for (size_t j = 0; j < count; j++) {
          unsigned digit = digits[j] * 2 + carry;
          digits[j] = (unsigned char)(digit % 10);
          carry = digit / 10;
        }
        if (carry)
          digits[count++] = (unsigned char)carry;
      }
      binary[widths[w]] = '\0';
      for (size_t i = 0; i < count; i++)
        decimal[i] = (char)('0' + digits[count - 1 - i]);
      decimal[count] = '\0';
      check(decimal, binary);
    }
  }
}

static void checkAddition(const char *leftText, const char *rightText,
                          const char *expected) {
  Integer *left = Integer¸fromCString(leftText);
  Integer *right = Integer¸fromCString(rightText);
  Integer *sum = Integer¸add(left, right);
  String *result = Integer·toStringRC(sum);
  assert(strcmp(result->data, expected) == 0);
  releaseRC(left);
  releaseRC(right);
  releaseRC(sum);
  releaseRC(result);
}

int main(void) {
  checkAddition("9223372036854775807", "1", "9223372036854775808");
  checkAddition("-9223372036854775807", "-1", "-9223372036854775808");
  checkAddition("27670116110564327422", "1", "27670116110564327423");
  checkAddition("-27670116110564327422", "-1", "-27670116110564327423");
  check("0", "0");
  check("0", "00000");
  check("5", "00101");
  check("127", "1111111");
  check("128", "10000000");
  check("9223372036854775807",
        "111111111111111111111111111111111111111111111111111111111111111");
  check("9223372036854775808",
        "1000000000000000000000000000000000000000000000000000000000000000");
  check("18446744073709551615",
        "1111111111111111111111111111111111111111111111111111111111111111");
  check("18446744073709551616",
        "10000000000000000000000000000000000000000000000000000000000000000");
  char allOnes[129];
  memset(allOnes, '1', 128);
  allOnes[128] = '\0';
  check("340282366920938463463374607431768211455", allOnes);
  uint64_t value = UINT64_C(0x9E3779B97F4A7C15);
  for (size_t sample = 0; sample < 100; sample++) {
    value = value * UINT64_C(6364136223846793005) + 1;
    char decimal[32], binary[65];
    snprintf(decimal, sizeof(decimal), "%" PRIu64, value);
    for (size_t i = 0; i < 64; i++)
      binary[i] = ((value >> (63 - i)) & 1) ? '1' : '0';
    binary[64] = '\0';
    check(decimal, binary);
  }
  checkWideSamples();
  for (int i = 0; i < 7; i++)
    checkPanics(i);
  return 0;
}
