#include "fields.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static void check(const char *trits, const char *binary) {
  String *text = String¸fromCString(trits);
  String *binaryText = String¸fromCString(binary);
  Field *input = Field¸fromString(FIELD_TERNARY, text);
  Field *encoded = encodeInterleavedTritPairs(input);
  Field *expected = Field¸fromString(FIELD_BINARY, binaryText);
  assert(encoded->length == strlen(binary));
  assert(Field¸equal(encoded, expected) == c_true);
  Field *decoded = decodeInterleavedTritPairs(expected);
  assert(Field¸equal(decoded, input) == c_true);
  String *inputAfter = Field¸toString(input);
  String *expectedAfter = Field¸toString(expected);
  assert(strcmp(inputAfter->data, trits) == 0);
  assert(strcmp(expectedAfter->data, binary) == 0);
  releaseRC(text);
  releaseRC(binaryText);
  releaseRC(input);
  releaseRC(encoded);
  releaseRC(expected);
  releaseRC(decoded);
  releaseRC(inputAfter);
  releaseRC(expectedAfter);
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
    if (which == 0 || which == 1) {
      String *text = String¸fromCString(which ? "101" : "10");
      Field *bits = Field¸fromString(FIELD_BINARY, text);
      decodeInterleavedTritPairs(bits);
    } else if (which == 2 || which == 3) {
      String *text = String¸fromCString(which == 2 ? "0" : "T");
      Field *field = Field¸fromString(which == 2 ? FIELD_BINARY : FIELD_TERNARY, text);
      if (which == 2)
        encodeInterleavedTritPairs(field);
      else
        decodeInterleavedTritPairs(field);
    } else if (which == 4) {
      Field tooLarge = {.kind = FIELD_TERNARY, .length = SIZE_MAX / 2 + 1};
      encodeInterleavedTritPairs(&tooLarge);
    } else if (which == 5) {
      String *text = String¸fromCString("T");
      Field *field = Field¸fromString(FIELD_TERNARY, text);
      field->words[1] = 1;
      encodeInterleavedTritPairs(field);
    } else {
      char binary[69];
      memset(binary, '0', 68);
      binary[64] = '1';
      binary[68] = '\0';
      String *text = String¸fromCString(binary);
      Field *bits = Field¸fromString(FIELD_BINARY, text);
      decodeInterleavedTritPairs(bits);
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
  const char symbols[] = {'T', '0', '1'};
  const char *pairs[] = {"00", "01", "11"};
  for (size_t length = 0, combinations = 1; length <= 8;
       length++, combinations *= 3) {
    for (size_t value = 0; value < combinations; value++) {
      char trits[9], bits[17];
      size_t remaining = value;
      for (size_t i = 0; i < length; i++) {
        size_t digit = remaining % 3;
        remaining /= 3;
        trits[i] = symbols[digit];
        bits[2 * i] = pairs[digit][0];
        bits[2 * i + 1] = pairs[digit][1];
      }
      trits[length] = '\0';
      bits[2 * length] = '\0';
      check(trits, bits);
    }
  }
  const size_t lengths[] = {31, 32, 33, 63, 64, 65, 127, 128, 129};
  for (size_t j = 0; j < sizeof(lengths) / sizeof(lengths[0]); j++) {
    char trits[130], bits[259];
    for (size_t i = 0; i < lengths[j]; i++) {
      size_t digit = (i * 17 + j) % 3;
      trits[i] = symbols[digit];
      bits[2 * i] = pairs[digit][0];
      bits[2 * i + 1] = pairs[digit][1];
    }
    trits[lengths[j]] = '\0';
    bits[2 * lengths[j]] = '\0';
    check(trits, bits);
  }
  checkFailure(0, "PANIC: Invalid interleaved trit pair\n");
  checkFailure(1, "PANIC: Interleaved trit decoding requires complete bit pairs\n");
  checkFailure(2, "PANIC: Interleaved trit encoding requires a tritfield\n");
  checkFailure(3, "PANIC: Interleaved trit decoding requires a bitfield\n");
  checkFailure(4, "PANIC: Interleaved trit encoding is too large\n");
  checkFailure(5, "PANIC: Invalid field lane\n");
  checkFailure(6, "PANIC: Invalid interleaved trit pair\n");
  return 0;
}
