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
  Field *bits = encodeSignedLEB128(value);
  assert(bits->length == count * 8);
  uint8_t *actual = Field¸toOctets(bits);
  assert(memcmp(actual, expected, count) == 0);
  Field *input = Field¸fromOctets(expected, count);
  Integer *decoded = decodeSignedLEB128(input);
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

static void checkFailure(const uint8_t *octets, size_t count,
                         const char *expected) {
  int errors[2];
  assert(pipe(errors) == 0);
  pid_t pid = fork();
  assert(pid >= 0);
  if (!pid) {
    assert(close(errors[0]) == 0);
    assert(dup2(errors[1], STDERR_FILENO) >= 0);
    assert(close(errors[1]) == 0);
    Field *bits = Field¸fromOctets(octets, count);
    decodeSignedLEB128(bits);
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
  struct {
    const char *number;
    uint8_t octets[4];
    size_t count;
  } cases[] = {
      {"0", {0x00}, 1}, {"-1", {0x7f}, 1}, {"-3", {0x7d}, 1},
      {"63", {0x3f}, 1}, {"64", {0xc0, 0x00}, 2},
      {"127", {0xff, 0x00}, 2}, {"128", {0x80, 0x01}, 2},
      {"-63", {0x41}, 1}, {"-64", {0x40}, 1},
      {"-65", {0xbf, 0x7f}, 2}, {"-128", {0x80, 0x7f}, 2},
      {"-129", {0xff, 0x7e}, 2}, {"624485", {0xe5, 0x8e, 0x26}, 3},
      {"-624485", {0x9b, 0xf1, 0x59}, 3},
      {"8191", {0xff, 0x3f}, 2}, {"8192", {0x80, 0xc0, 0x00}, 3},
      {"-8192", {0x80, 0x40}, 2}, {"-8193", {0xff, 0xbf, 0x7f}, 3},
  };
  for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++)
    check(cases[i].number, cases[i].octets, cases[i].count);

  uint8_t wide[37];
  memset(wide, 0x80, 9);
  wide[9] = 0x7f;
  check("-9223372036854775808", wide, 10);
  wide[9] = 0x01;
  check("9223372036854775808", wide, 10);
  memset(wide, 0xff, 9);
  wide[9] = 0x00;
  check("9223372036854775807", wide, 10);
  wide[9] = 0x7e;
  check("-9223372036854775809", wide, 10);
  memset(wide, 0x80, 18);
  wide[18] = 0x02;
  check("170141183460469231731687303715884105728", wide, 19);
  wide[18] = 0x7e;
  check("-170141183460469231731687303715884105728", wide, 19);
  memset(wide, 0x80, 36);
  wide[36] = 0x08;
  check("57896044618658097711785492504343953926634992332820282019728792003956564819968",
        wide, 37);
  wide[36] = 0x78;
  check("-57896044618658097711785492504343953926634992332820282019728792003956564819968",
        wide, 37);
  const uint8_t mixedPositive[] = {
      0xc0, 0xf5, 0xf2, 0x96, 0x97, 0x92, 0xd7, 0x8d, 0xf8,
      0xcf, 0xd6, 0xce, 0xfb, 0xe0, 0xdb, 0xe5, 0xc6, 0x94,
      0xf1, 0x87, 0x93, 0xbb, 0xa2, 0x9b, 0x94, 0x83, 0x8d,
      0x88, 0xab, 0x86, 0xda, 0x8e, 0x9c, 0xfb, 0xea, 0x15,
  };
  const uint8_t mixedNegative[] = {
      0xc0, 0x8a, 0x8d, 0xe9, 0xe8, 0xed, 0xa8, 0xf2, 0x87,
      0xb0, 0xa9, 0xb1, 0x84, 0x9f, 0xa4, 0x9a, 0xb9, 0xeb,
      0x8e, 0xf8, 0xec, 0xc4, 0xdd, 0xe4, 0xeb, 0xfc, 0xf2,
      0xf7, 0xd4, 0xf9, 0xa5, 0xf1, 0xe3, 0x84, 0x95, 0x6a,
  };
  check("1234567890123456789012345678901234567890123456789012345678901234567890123456",
        mixedPositive, sizeof(mixedPositive));
  check("-1234567890123456789012345678901234567890123456789012345678901234567890123456",
        mixedNegative, sizeof(mixedNegative));

  uint64_t state = UINT64_C(0x9E3779B97F4A7C15);
  for (size_t sample = 0; sample < 300; sample++) {
    state = state * UINT64_C(6364136223846793005) + 1;
    __int128 remaining = (__int128)state - ((__int128)1 << 63);
    int64_t number = (int64_t)remaining;
    uint8_t bytes[10];
    size_t count = 0;
    bool more;
    do {
      __int128 quotient = remaining / 128;
      int digit = (int)(remaining % 128);
      if (digit < 0) {
        digit += 128;
        quotient--;
      }
      more = !((quotient == 0 && !(digit & 0x40)) ||
               (quotient == -1 && (digit & 0x40)));
      bytes[count++] = (uint8_t)digit | (more ? 0x80 : 0);
      remaining = quotient;
    } while (more);
    char decimal[32];
    snprintf(decimal, sizeof(decimal), "%" PRId64, number);
    check(decimal, bytes, count);
  }

  const uint8_t empty[] = {0};
  const uint8_t truncated[] = {0x80};
  const uint8_t trailing[] = {0x7f, 0};
  const uint8_t positiveOverlong[] = {0x80, 0x00};
  const uint8_t negativeOverlong[] = {0xff, 0x7f};
  checkFailure(empty, 0, "PANIC: Signed LEB128 requires at least one octet\n");
  checkFailure(truncated, 1, "PANIC: Invalid signed LEB128 termination\n");
  checkFailure(trailing, 2, "PANIC: Invalid signed LEB128 termination\n");
  checkFailure(positiveOverlong, 2, "PANIC: Non-minimal signed LEB128\n");
  checkFailure(negativeOverlong, 2, "PANIC: Non-minimal signed LEB128\n");
  return 0;
}
