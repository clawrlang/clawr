#include "integer_codec.h"
#include <assert.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static void check(const char *decimal, const uint8_t *expected, size_t count) {
  Integer *value = Integer¸fromCString(decimal);
  Field *bits = encodeUnsignedLEB128(value);
  assert(bits->length == count * 8);
  uint8_t *actual = Field¸toOctets(bits);
  assert(memcmp(actual, expected, count) == 0);
  Field *input = Field¸fromOctets(expected, count);
  Integer *decoded = decodeUnsignedLEB128(input);
  String *result = Integer·toStringRC(decoded);
  String *original = Integer·toStringRC(value);
  assert(strcmp(result->data, decimal) == 0);
  assert(strcmp(original->data, decimal) == 0);
  free(actual);
  releaseRC(value);
  releaseRC(bits);
  releaseRC(input);
  releaseRC(decoded);
  releaseRC(result);
  releaseRC(original);
}

static void checkFailure(const uint8_t *octets, size_t count, bool negative,
                         const char *expected) {
  int errors[2];
  assert(pipe(errors) == 0);
  pid_t pid = fork();
  assert(pid >= 0);
  if (!pid) {
    assert(close(errors[0]) == 0);
    assert(dup2(errors[1], STDERR_FILENO) >= 0);
    assert(close(errors[1]) == 0);
    if (negative) {
      Integer *value = Integer¸fromInt64(-1);
      encodeUnsignedLEB128(value);
    } else {
      Field *bits = Field¸fromOctets(octets, count);
      decodeUnsignedLEB128(bits);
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
  const uint8_t zero[] = {0}, max7[] = {0x7f}, first8[] = {0x80, 1};
  const uint8_t example[] = {0xac, 2}, max14[] = {0xff, 0x7f};
  const uint8_t first15[] = {0x80, 0x80, 1};
  check("0", zero, sizeof(zero));
  check("127", max7, sizeof(max7));
  check("128", first8, sizeof(first8));
  check("300", example, sizeof(example));
  check("16383", max14, sizeof(max14));
  check("16384", first15, sizeof(first15));

  uint8_t wide[37];
  memset(wide, 0x80, 9);
  wide[9] = 2;
  check("18446744073709551616", wide, 10);
  memset(wide, 0xff, 18);
  wide[18] = 3;
  check("340282366920938463463374607431768211455", wide, 19);
  memset(wide, 0x80, 36);
  wide[36] = 0x10;
  check("115792089237316195423570985008687907853269984665640564039457584007913129639936",
        wide, 37);

  uint64_t state = UINT64_C(0x9E3779B97F4A7C15);
  for (size_t sample = 0; sample < 200; sample++) {
    state = state * UINT64_C(6364136223846793005) + 1;
    uint64_t remaining = state;
    uint8_t bytes[10];
    size_t count = 0;
    do {
      uint8_t payload = remaining & 0x7f;
      remaining >>= 7;
      bytes[count++] = payload | (remaining ? 0x80 : 0);
    } while (remaining);
    char decimal[32];
    snprintf(decimal, sizeof(decimal), "%" PRIu64, state);
    check(decimal, bytes, count);
  }

  const uint8_t truncated[] = {0x80};
  const uint8_t trailing[] = {0, 1};
  const uint8_t overlong[] = {0x81, 0};
  checkFailure(zero, 0, false, "PANIC: Unsigned LEB128 requires at least one octet\n");
  checkFailure(truncated, 1, false, "PANIC: Invalid unsigned LEB128 termination\n");
  checkFailure(trailing, 2, false, "PANIC: Invalid unsigned LEB128 termination\n");
  checkFailure(overlong, 2, false, "PANIC: Non-minimal unsigned LEB128\n");
  checkFailure(zero, 1, true, "PANIC: Unsigned LEB128 encoding requires a non-negative value\n");
  return 0;
}
