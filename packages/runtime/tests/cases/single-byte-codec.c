#include "single_byte_codec.h"
#include <assert.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static void checkValues(bool latin1) {
  uint8_t octets[256], utf8[384];
  size_t limit = latin1 ? 256 : 128, utf8Length = 0;
  for (size_t i = 0; i < limit; i++) {
    octets[i] = (uint8_t)i;
    if (i < 0x80) {
      utf8[utf8Length++] = (uint8_t)i;
    } else {
      utf8[utf8Length++] = (uint8_t)(0xC0 | (i >> 6));
      utf8[utf8Length++] = (uint8_t)(0x80 | (i & 0x3F));
    }
  }
  String *text = String¸fromBytes((const char *)utf8, utf8Length);
  Field *bits = latin1 ? encodeLatin1Text(text) : encodeASCIIText(text);
  assert(bits->length == limit * 8);
  uint8_t *actual = Field¸toOctets(bits);
  assert(memcmp(actual, octets, limit) == 0);
  Field *input = Field¸fromOctets(octets, limit);
  String *decoded = latin1 ? decodeLatin1Text(input) : decodeASCIIText(input);
  assert(decoded->length == utf8Length);
  assert(memcmp(decoded->data, utf8, utf8Length) == 0);
  free(actual);
  releaseRC(text);
  releaseRC(bits);
  releaseRC(input);
  releaseRC(decoded);
}

static void checkFailure(const uint8_t *data, size_t length, bool encode,
                         bool latin1, const char *expected) {
  int errors[2];
  assert(pipe(errors) == 0);
  pid_t pid = fork();
  assert(pid >= 0);
  if (!pid) {
    assert(close(errors[0]) == 0);
    assert(dup2(errors[1], STDERR_FILENO) >= 0);
    assert(close(errors[1]) == 0);
    if (encode) {
      String *text = String¸fromBytes((const char *)data, length);
      if (latin1)
        encodeLatin1Text(text);
      else
        encodeASCIIText(text);
    } else {
      Field *bits = Field¸fromOctets(data, length);
      if (latin1)
        decodeLatin1Text(bits);
      else
        decodeASCIIText(bits);
    }
    _exit(0);
  }
  assert(close(errors[1]) == 0);
  int status;
  assert(waitpid(pid, &status, 0) == pid);
  assert(WIFEXITED(status) && WEXITSTATUS(status) == 1);
  char actual[128] = {0};
  assert(read(errors[0], actual, sizeof(actual) - 1) > 0);
  assert(strcmp(actual, expected) == 0);
  assert(close(errors[0]) == 0);
}

int main(void) {
  checkValues(false);
  checkValues(true);
  const uint8_t empty = 0;
  String *text = String¸fromBytes((const char *)&empty, 0);
  Field *ascii = encodeASCIIText(text), *latin1 = encodeLatin1Text(text);
  String *asciiText = decodeASCIIText(ascii), *latinText = decodeLatin1Text(latin1);
  assert(ascii->length == 0 && latin1->length == 0);
  assert(asciiText->length == 0 && latinText->length == 0);
  releaseRC(text);
  releaseRC(ascii);
  releaseRC(latin1);
  releaseRC(asciiText);
  releaseRC(latinText);

  const uint8_t nonAscii[] = {0xC2, 0x80};
  const uint8_t nonLatin1[] = {0xC4, 0x80};
  const uint8_t euro[] = {0xE2, 0x82, 0xAC};
  const uint8_t supplementary[] = {0xF0, 0x9F, 0x98, 0x80};
  const uint8_t badAscii[] = {0, 0x80};
  const uint8_t malformed[][3] = {
      {0xC0, 0x80, 0}, {0xC2, 0x41, 0}, {0xC3, 0, 0}, {0, 0x80, 0},
  };
  checkFailure(nonAscii, sizeof(nonAscii), true, false,
               "PANIC: Text cannot be encoded as ASCII\n");
  checkFailure(nonLatin1, sizeof(nonLatin1), true, true,
               "PANIC: Text cannot be encoded as Latin-1\n");
  checkFailure(euro, sizeof(euro), true, true,
               "PANIC: Text cannot be encoded as Latin-1\n");
  checkFailure(supplementary, sizeof(supplementary), true, true,
               "PANIC: Text cannot be encoded as Latin-1\n");
  checkFailure(badAscii, sizeof(badAscii), false, false, "PANIC: Invalid ASCII\n");
  for (size_t i = 0; i < sizeof(malformed) / sizeof(malformed[0]); i++)
    checkFailure(malformed[i], 2, true, true,
                 "PANIC: Text cannot be encoded as Latin-1\n");
  const uint8_t truncated[] = {0xC3};
  checkFailure(truncated, sizeof(truncated), true, true,
               "PANIC: Text cannot be encoded as Latin-1\n");
  return 0;
}
