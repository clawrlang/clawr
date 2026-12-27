#include "single_byte_codec.h"
#include "panic.h"

#include <stdlib.h>

static Field *encodeSingleByte(String *text, bool latin1) {
  if (!text || !text->data)
    panic("Single-byte encoding requires a string");
  uint8_t *octets = malloc(text->length ? text->length : 1);
  if (!octets)
    panic("Out of memory encoding text");
  const uint8_t *bytes = (const uint8_t *)text->data;
  size_t count = 0;
  for (size_t i = 0; i < text->length; i++) {
    uint8_t byte = bytes[i];
    if (byte <= 0x7F) {
      octets[count++] = byte;
    } else if (latin1 && (byte == 0xC2 || byte == 0xC3) &&
               i + 1 < text->length && bytes[i + 1] >= 0x80 &&
               bytes[i + 1] <= 0xBF) {
      octets[count++] = (uint8_t)(((byte & 0x03) << 6) | (bytes[++i] & 0x3F));
    } else {
      panic(latin1 ? "Text cannot be encoded as Latin-1"
                   : "Text cannot be encoded as ASCII");
    }
  }
  Field *result = Field¸fromOctets(octets, count);
  free(octets);
  return result;
}

static String *decodeSingleByte(Field *bits, bool latin1) {
  uint8_t *octets = Field¸toOctets(bits);
  size_t length = bits->length / 8;
  if (length > SIZE_MAX / 2)
    panic("Decoded text is too large");
  uint8_t *bytes = malloc(length ? length * 2 : 1);
  if (!bytes)
    panic("Out of memory decoding text");
  size_t count = 0;
  for (size_t i = 0; i < length; i++) {
    uint8_t byte = octets[i];
    if (byte <= 0x7F) {
      bytes[count++] = byte;
    } else if (latin1) {
      bytes[count++] = (uint8_t)(0xC0 | (byte >> 6));
      bytes[count++] = (uint8_t)(0x80 | (byte & 0x3F));
    } else {
      panic("Invalid ASCII");
    }
  }
  String *result = String¸fromBytes((const char *)bytes, count);
  free(bytes);
  free(octets);
  return result;
}

__attribute__((visibility("default")))
Field *encodeASCIIText(String *text) { return encodeSingleByte(text, false); }

__attribute__((visibility("default")))
String *decodeASCIIText(Field *bits) { return decodeSingleByte(bits, false); }

__attribute__((visibility("default")))
Field *encodeLatin1Text(String *text) { return encodeSingleByte(text, true); }

__attribute__((visibility("default")))
String *decodeLatin1Text(Field *bits) { return decodeSingleByte(bits, true); }
