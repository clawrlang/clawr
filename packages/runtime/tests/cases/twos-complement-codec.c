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
  Field *bits = encodeTwosComplementBinaryInteger(value, width);
  String *actual = Field¸toString(bits);
  assert(actual->length == length && memcmp(actual->data, expected, length) == 0);
  String *expectedString = String¸fromCString(expected);
  Field *input = Field¸fromString(FIELD_BINARY, expectedString);
  Integer *decoded = decodeTwosComplementBinaryInteger(input);
  String *decodedText = Integer·toStringRC(decoded);
  String *inputText = Integer·toStringRC(value);
  assert(strcmp(decodedText->data, decimal) == 0);
  assert(strcmp(inputText->data, decimal) == 0);
  assert(Integer·toInt64(width) == (int64_t)length);
  releaseRC(value);
  releaseRC(width);
  releaseRC(bits);
  releaseRC(actual);
  releaseRC(expectedString);
  releaseRC(input);
  releaseRC(decoded);
  releaseRC(decodedText);
  releaseRC(inputText);
}

static void checkSmall(int64_t value, size_t width) {
  char decimal[32], binary[65];
  uint64_t bits = (uint64_t)value;
  snprintf(decimal, sizeof(decimal), "%" PRId64, value);
  for (size_t i = 0; i < width; i++)
    binary[i] = ((bits >> (width - 1 - i)) & 1) ? '1' : '0';
  binary[width] = '\0';
  check(decimal, binary);
}

static void checkOctets(const char *decimal, const uint8_t *octets, size_t count) {
  char binary[257];
  assert(count <= 32);
  for (size_t i = 0; i < count * 8; i++)
    binary[i] = (octets[i / 8] >> (7 - i % 8)) & 1 ? '1' : '0';
  binary[count * 8] = '\0';
  check(decimal, binary);
}

static void checkFailure(int which, const char *expected) {
  int errors[2];
  assert(pipe(errors) == 0);
  pid_t pid = fork();
  assert(pid >= 0);
  if (!pid) {
    assert(close(errors[0]) == 0);
    assert(dup2(errors[1], STDERR_FILENO) >= 0);
    assert(close(errors[1]) == 0);
    if (which <= 5 || which >= 8) {
      const char *values[] = {"16", "-17", "1", "-2", "0", "0",
                              "170141183460469231731687303715884105728",
                              "-170141183460469231731687303715884105729"};
      const int64_t widths[] = {5, 5, 1, 1, 0, -1};
      const char *number = which == 10 ? "0" : values[which >= 8 ? which - 2 : which];
      Integer *value = Integer¸fromCString(number);
      int64_t widthValue = which >= 8 ? 128 : widths[which];
      Integer *width = which == 10 ? Integer¸fromCString("18446744073709551616")
                                   : Integer¸fromInt64(widthValue);
      encodeTwosComplementBinaryInteger(value, width);
    } else {
      String *text = String¸fromCString(which == 6 ? "" : "0");
      Field *bits = Field¸fromString(which == 6 ? FIELD_BINARY : FIELD_TERNARY, text);
      decodeTwosComplementBinaryInteger(bits);
    }
    _exit(0);
  }
  assert(close(errors[1]) == 0);
  int status;
  assert(waitpid(pid, &status, 0) == pid);
  assert(WIFEXITED(status) && WEXITSTATUS(status) == 1);
  char actual[160] = {0};
  assert(read(errors[0], actual, sizeof(actual) - 1) > 0);
  assert(strcmp(actual, expected) == 0);
  assert(close(errors[0]) == 0);
}

int main(void) {
  for (size_t width = 1; width <= 10; width++) {
    int64_t bound = INT64_C(1) << (width - 1);
    for (int64_t value = -bound; value < bound; value++)
      checkSmall(value, width);
  }
  check("-3", "11101");
  check("-3", "11111101");
  check("5", "00101");
  check("0", "00000");

  uint64_t state = UINT64_C(0x9E3779B97F4A7C15);
  for (size_t i = 0; i < 200; i++) {
    state = state * UINT64_C(6364136223846793005) + 1;
    __int128 number = (__int128)state - ((__int128)1 << 63);
    checkSmall((int64_t)number, 64);
  }
  checkSmall(INT64_MIN, 64);
  checkSmall(INT64_MAX, 64);

  char wide[131];
  wide[0] = '1';
  memset(wide + 1, '0', 128);
  wide[129] = '\0';
  check("-340282366920938463463374607431768211456", wide);
  wide[0] = '0';
  wide[1] = '1';
  memset(wide + 2, '0', 128);
  wide[130] = '\0';
  check("340282366920938463463374607431768211456", wide);
  memset(wide, '1', 130);
  check("-1", wide);

  const uint8_t positive[] = {
      0x02, 0xba, 0xbd, 0x9c, 0x1d, 0x68, 0x32, 0xb1, 0x03, 0x41, 0x94,
      0x36, 0x89, 0xd9, 0x30, 0xfc, 0x4a, 0x46, 0xcb, 0x6f, 0x07, 0xb9,
      0xd5, 0xa7, 0xf8, 0x1b, 0x5c, 0x91, 0x72, 0xdc, 0xba, 0xc0,
  };
  const uint8_t negative[] = {
      0xfd, 0x45, 0x42, 0x63, 0xe2, 0x97, 0xcd, 0x4e, 0xfc, 0xbe, 0x6b,
      0xc9, 0x76, 0x26, 0xcf, 0x03, 0xb5, 0xb9, 0x34, 0x90, 0xf8, 0x46,
      0x2a, 0x58, 0x07, 0xe4, 0xa3, 0x6e, 0x8d, 0x23, 0x45, 0x40,
  };
  checkOctets("1234567890123456789012345678901234567890123456789012345678901234567890123456",
              positive, sizeof(positive));
  checkOctets("-1234567890123456789012345678901234567890123456789012345678901234567890123456",
              negative, sizeof(negative));

  for (int i = 0; i < 4; i++)
    checkFailure(i, "PANIC: Two's-complement value does not fit the width\n");
  checkFailure(4, "PANIC: Two's-complement encoding requires a positive width\n");
  checkFailure(5, "PANIC: Field index or count cannot be negative\n");
  checkFailure(6, "PANIC: Two's-complement decoding requires a nonempty binary field\n");
  checkFailure(7, "PANIC: Two's-complement decoding requires a nonempty binary field\n");
  checkFailure(8, "PANIC: Two's-complement value does not fit the width\n");
  checkFailure(9, "PANIC: Two's-complement value does not fit the width\n");
  checkFailure(10, "PANIC: Field index or count is too large\n");
  return 0;
}
