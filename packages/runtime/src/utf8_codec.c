#include "utf8_codec.h"
#include "panic.h"

#include <stdlib.h>

static bool continuation(uint8_t byte) {
  return byte >= 0x80 && byte <= 0xBF;
}

static void requireUTF8(const uint8_t *bytes, size_t length) {
  for (size_t i = 0; i < length;) {
    uint8_t first = bytes[i++];
    if (first <= 0x7F)
      continue;

    size_t extra = 0;
    uint8_t minSecond = 0x80, maxSecond = 0xBF;
    if (first >= 0xC2 && first <= 0xDF) {
      extra = 1;
    } else if (first >= 0xE0 && first <= 0xEF) {
      extra = 2;
      if (first == 0xE0)
        minSecond = 0xA0;
      if (first == 0xED)
        maxSecond = 0x9F;
    } else if (first >= 0xF0 && first <= 0xF4) {
      extra = 3;
      if (first == 0xF0)
        minSecond = 0x90;
      if (first == 0xF4)
        maxSecond = 0x8F;
    } else {
      panic("Invalid UTF-8");
    }
    if (length - i < extra || bytes[i] < minSecond || bytes[i] > maxSecond)
      panic("Invalid UTF-8");
    i++;
    for (size_t n = 1; n < extra; n++, i++)
      if (!continuation(bytes[i]))
        panic("Invalid UTF-8");
  }
}

__attribute__((visibility("default")))
Field *encodeUTF8Text(String *text) {
  if (!text || !text->data)
    panic("UTF-8 encoding requires a string");
  requireUTF8((const uint8_t *)text->data, text->length);
  return Field¸fromOctets((const uint8_t *)text->data, text->length);
}

__attribute__((visibility("default")))
String *decodeUTF8Text(Field *bits) {
  uint8_t *octets = Field¸toOctets(bits);
  size_t length = bits->length / 8;
  requireUTF8(octets, length);
  String *result = String¸fromBytes((const char *)octets, length);
  free(octets);
  return result;
}
