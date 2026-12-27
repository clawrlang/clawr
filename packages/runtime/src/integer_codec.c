#include "integer_codec.h"
#include "panic.h"

#include <stdlib.h>
#include <string.h>

__attribute__((visibility("default")))
Field *encodeUnsignedBinaryInteger(Integer *value, Integer *width) {
  if (!value || !width)
    panic("Unsigned binary encoding requires a value and width");
  if (Integer¸compare(value, &Integer¸zero) < 0)
    panic("Unsigned binary encoding requires a non-negative value");
  size_t count = Field¸sizeInteger(width);
  if (!count)
    panic("Unsigned binary encoding requires a positive width");

  char *lanes = malloc(count);
  if (!lanes)
    panic("Out of memory encoding an unsigned binary integer");
  memset(lanes, '0', count);
  Integer *remaining = retainRC(value);
  mutateRC(remaining);
  Integer *one = Integer¸fromInt64(1);
  size_t i = count;
  while (i > 0 && Integer¸compare(remaining, &Integer¸zero) != 0) {
    digit_t bit = Integer·divide(remaining, 2);
    if (bit == -1) {
      // Balanced digits can produce a ceiling quotient and remainder -1.
      Integer·decrement(remaining, one);
      bit = 1;
    }
    if (bit != 0 && bit != 1)
      panic("Invalid unsigned binary integer remainder");
    lanes[--i] = bit ? '1' : '0';
  }
  if (Integer¸compare(remaining, &Integer¸zero) != 0)
    panic("Unsigned binary value does not fit the width");
  releaseRC(one);
  releaseRC(remaining);
  String *text = String¸fromBytes(lanes, count);
  free(lanes);
  Field *result = Field¸fromString(FIELD_BINARY, text);
  releaseRC(text);
  return result;
}

__attribute__((visibility("default")))
Integer *decodeUnsignedBinaryInteger(Field *bits) {
  if (!bits || bits->kind != FIELD_BINARY || !bits->length)
    panic("Unsigned binary decoding requires a nonempty binary field");
  Integer *value = Integer¸fromInt64(0);
  Integer *two = Integer¸fromInt64(2);
  Integer *one = Integer¸fromInt64(1);
  for (size_t i = 0; i < bits->length; i++) {
    Integer *next = Integer¸multiply(value, two);
    releaseRC(value);
    value = next;
    if (Field¸lane(bits, i) == c_true) {
      next = Integer¸add(value, one);
      releaseRC(value);
      value = next;
    }
  }
  releaseRC(two);
  releaseRC(one);
  return value;
}

__attribute__((visibility("default")))
Field *encodeUnsignedLEB128(Integer *value) {
  if (!value || Integer¸compare(value, &Integer¸zero) < 0)
    panic("Unsigned LEB128 encoding requires a non-negative value");

  size_t count = 0, capacity = 16;
  uint8_t *octets = malloc(capacity);
  if (!octets)
    panic("Out of memory encoding unsigned LEB128");
  Integer *remaining = retainRC(value);
  mutateRC(remaining);
  Integer *one = Integer¸fromInt64(1);
  do {
    digit_t digit = Integer·divide(remaining, 128);
    if (digit < 0) {
      Integer·decrement(remaining, one);
      digit += 128;
    }
    if (digit < 0 || digit > 127)
      panic("Invalid unsigned LEB128 remainder");
    if (count == capacity) {
      if (capacity > SIZE_MAX / 2)
        panic("Unsigned LEB128 encoding is too large");
      capacity *= 2;
      uint8_t *expanded = realloc(octets, capacity);
      if (!expanded)
        panic("Out of memory encoding unsigned LEB128");
      octets = expanded;
    }
    octets[count++] = (uint8_t)digit |
                      (Integer¸compare(remaining, &Integer¸zero) != 0 ? 0x80 : 0);
  } while (Integer¸compare(remaining, &Integer¸zero) != 0);
  releaseRC(one);
  releaseRC(remaining);
  Field *result = Field¸fromOctets(octets, count);
  free(octets);
  return result;
}

__attribute__((visibility("default")))
Integer *decodeUnsignedLEB128(Field *bits) {
  uint8_t *octets = Field¸toOctets(bits);
  size_t count = bits->length / 8;
  if (!count)
    panic("Unsigned LEB128 requires at least one octet");
  for (size_t i = 0; i < count; i++) {
    bool continuation = (octets[i] & 0x80) != 0;
    if (continuation != (i + 1 < count))
      panic("Invalid unsigned LEB128 termination");
  }
  if (count > 1 && octets[count - 1] == 0)
    panic("Non-minimal unsigned LEB128");

  Integer *value = Integer¸fromInt64(0);
  Integer *base = Integer¸fromInt64(128);
  for (size_t i = count; i > 0; i--) {
    Integer *next = Integer¸multiply(value, base);
    releaseRC(value);
    Integer *digit = Integer¸fromInt64(octets[i - 1] & 0x7F);
    value = Integer¸add(next, digit);
    releaseRC(next);
    releaseRC(digit);
  }
  free(octets);
  releaseRC(base);
  return value;
}

__attribute__((visibility("default")))
Integer *unsignedLEB128LimitExceeded(void) {
  panic("Unsigned LEB128 exceeds the octet limit");
}
