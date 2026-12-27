#include "utf8_codec.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static void checkAllScalars(void) {
  uint8_t *bytes = malloc(4 * 0x110000);
  assert(bytes);
  size_t length = 0;
  for (uint32_t scalar = 0; scalar <= 0x10FFFF; scalar++) {
    if (scalar >= 0xD800 && scalar <= 0xDFFF)
      continue;
    if (scalar < 0x80) {
      bytes[length++] = (uint8_t)scalar;
    } else if (scalar < 0x800) {
      bytes[length++] = (uint8_t)(0xC0 | (scalar >> 6));
      bytes[length++] = (uint8_t)(0x80 | (scalar & 0x3F));
    } else if (scalar < 0x10000) {
      bytes[length++] = (uint8_t)(0xE0 | (scalar >> 12));
      bytes[length++] = (uint8_t)(0x80 | ((scalar >> 6) & 0x3F));
      bytes[length++] = (uint8_t)(0x80 | (scalar & 0x3F));
    } else {
      bytes[length++] = (uint8_t)(0xF0 | (scalar >> 18));
      bytes[length++] = (uint8_t)(0x80 | ((scalar >> 12) & 0x3F));
      bytes[length++] = (uint8_t)(0x80 | ((scalar >> 6) & 0x3F));
      bytes[length++] = (uint8_t)(0x80 | (scalar & 0x3F));
    }
  }
  String *text = String¸fromBytes((const char *)bytes, length);
  Field *bits = encodeUTF8Text(text);
  assert(bits->length == length * 8);
  uint8_t *encoded = Field¸toOctets(bits);
  assert(memcmp(encoded, bytes, length) == 0);
  String *decoded = decodeUTF8Text(bits);
  assert(decoded->length == length);
  assert(memcmp(decoded->data, bytes, length) == 0);
  free(encoded);
  free(bytes);
  releaseRC(decoded);
  releaseRC(bits);
  releaseRC(text);
}

typedef struct {
  uint8_t bytes[4];
  size_t length;
} Invalid;

static void checkInvalid(const Invalid *invalid, bool encode) {
  int errors[2];
  assert(pipe(errors) == 0);
  pid_t pid = fork();
  assert(pid >= 0);
  if (!pid) {
    assert(close(errors[0]) == 0);
    assert(dup2(errors[1], STDERR_FILENO) >= 0);
    assert(close(errors[1]) == 0);
    if (encode) {
      String *text = String¸fromBytes((const char *)invalid->bytes,
                                      invalid->length);
      encodeUTF8Text(text);
    } else {
      Field *bits = Field¸fromOctets(invalid->bytes, invalid->length);
      decodeUTF8Text(bits);
    }
    _exit(0);
  }
  assert(close(errors[1]) == 0);
  int status;
  assert(waitpid(pid, &status, 0) == pid);
  assert(WIFEXITED(status) && WEXITSTATUS(status) == 1);
  char actual[128] = {0};
  assert(read(errors[0], actual, sizeof(actual) - 1) > 0);
  assert(strcmp(actual, "PANIC: Invalid UTF-8\n") == 0);
  assert(close(errors[0]) == 0);
}

int main(void) {
  checkAllScalars();
  const Invalid invalid[] = {
      {{0x80}, 1}, {{0xBF}, 1}, {{0xC0, 0x80}, 2}, {{0xC1, 0xBF}, 2},
      {{0xC2}, 1}, {{0xC2, 0x41}, 2}, {{0xE0, 0x9F, 0xBF}, 3},
      {{0xED, 0xA0, 0x80}, 3}, {{0xED, 0xBF, 0xBF}, 3},
      {{0xE1, 0x80}, 2}, {{0xE1, 0x80, 0x41}, 3},
      {{0xF0, 0x8F, 0xBF, 0xBF}, 4}, {{0xF4, 0x90, 0x80, 0x80}, 4},
      {{0xF5, 0x80, 0x80, 0x80}, 4}, {{0xFF}, 1},
      {{0xF0, 0x90, 0x80}, 3}, {{0xF0, 0x90, 0x80, 0x41}, 4},
      {{0x41, 0x00, 0x80}, 3},
  };
  for (size_t i = 0; i < sizeof(invalid) / sizeof(invalid[0]); i++) {
    checkInvalid(&invalid[i], true);
    checkInvalid(&invalid[i], false);
  }
  const uint8_t empty = 0;
  String *text = String¸fromBytes((const char *)&empty, 0);
  Field *bits = encodeUTF8Text(text);
  String *decoded = decodeUTF8Text(bits);
  assert(bits->length == 0 && decoded->length == 0);
  releaseRC(decoded);
  releaseRC(bits);
  releaseRC(text);
  return 0;
}
