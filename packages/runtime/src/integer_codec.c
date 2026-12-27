#include "integer_codec.h"
#include "panic.h"

#include <stdlib.h>
#include <string.h>

static Field *encodeBinaryInteger(Integer *value, Integer *width, bool isSigned) {
  if (!value || !width)
    panic(isSigned ? "Two's-complement encoding requires a value and width"
                   : "Unsigned binary encoding requires a value and width");
  bool negative = Integer¸compare(value, &Integer¸zero) < 0;
  if (!isSigned && negative)
    panic("Unsigned binary encoding requires a non-negative value");
  size_t count = Field¸sizeInteger(width);
  if (!count)
    panic(isSigned ? "Two's-complement encoding requires a positive width"
                   : "Unsigned binary encoding requires a positive width");

  char *lanes = malloc(count);
  if (!lanes)
    panic(isSigned ? "Out of memory encoding a two's-complement integer"
                   : "Out of memory encoding an unsigned binary integer");
  memset(lanes, negative ? '1' : '0', count);
  Integer *remaining = retainRC(value);
  mutateRC(remaining);
  Integer *one = Integer¸fromInt64(1);
  Integer *minusOne = negative ? Integer¸fromInt64(-1) : NULL;
  Integer *extension = negative ? minusOne : &Integer¸zero;
  size_t i = count;
  while (i > 0 && Integer¸compare(remaining, extension) != 0) {
    digit_t bit = Integer·divide(remaining, 2);
    if (bit == -1) {
      // Convert truncating division to floor division for negative values.
      Integer·decrement(remaining, one);
      bit = 1;
    }
    if (bit != 0 && bit != 1)
      panic(isSigned ? "Invalid two's-complement integer remainder"
                     : "Invalid unsigned binary integer remainder");
    lanes[--i] = bit ? '1' : '0';
  }
  if (Integer¸compare(remaining, extension) != 0 ||
      (isSigned && (lanes[0] == '1') != negative))
    panic(isSigned ? "Two's-complement value does not fit the width"
                   : "Unsigned binary value does not fit the width");
  releaseRC(one);
  releaseRC(minusOne);
  releaseRC(remaining);
  String *text = String¸fromBytes(lanes, count);
  free(lanes);
  Field *result = Field¸fromString(FIELD_BINARY, text);
  releaseRC(text);
  return result;
}

static Integer *decodeBinaryInteger(Field *bits, bool isSigned) {
  if (!bits || bits->kind != FIELD_BINARY || !bits->length)
    panic(isSigned ? "Two's-complement decoding requires a nonempty binary field"
                   : "Unsigned binary decoding requires a nonempty binary field");
  Integer *value = Integer¸fromInt64(
      isSigned && Field¸lane(bits, 0) == c_true ? -1 : 0);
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
Field *encodeUnsignedBinaryInteger(Integer *value, Integer *width) {
  return encodeBinaryInteger(value, width, false);
}

__attribute__((visibility("default")))
Integer *decodeUnsignedBinaryInteger(Field *bits) {
  return decodeBinaryInteger(bits, false);
}

__attribute__((visibility("default")))
Field *encodeTwosComplementBinaryInteger(Integer *value, Integer *width) {
  return encodeBinaryInteger(value, width, true);
}

__attribute__((visibility("default")))
Integer *decodeTwosComplementBinaryInteger(Field *bits) {
  return decodeBinaryInteger(bits, true);
}

static Field *encodeLEB128(Integer *value, bool isSigned) {
  if (!value)
    panic(isSigned ? "Signed LEB128 encoding requires an integer"
                   : "Unsigned LEB128 encoding requires a non-negative value");
  if (!isSigned && Integer¸compare(value, &Integer¸zero) < 0)
    panic("Unsigned LEB128 encoding requires a non-negative value");

  size_t count = 0, capacity = 16;
  uint8_t *octets = malloc(capacity);
  if (!octets)
    panic(isSigned ? "Out of memory encoding signed LEB128"
                   : "Out of memory encoding unsigned LEB128");
  Integer *remaining = retainRC(value);
  mutateRC(remaining);
  Integer *one = Integer¸fromInt64(1);
  Integer *minusOne = isSigned ? Integer¸fromInt64(-1) : NULL;
  bool more;
  do {
    digit_t digit = Integer·divide(remaining, 128);
    if (digit < 0) {
      Integer·decrement(remaining, one);
      digit += 128;
    }
    if (digit < 0 || digit > 127)
      panic(isSigned ? "Invalid signed LEB128 remainder"
                     : "Invalid unsigned LEB128 remainder");
    if (count == capacity) {
      if (capacity > SIZE_MAX / 2)
        panic(isSigned ? "Signed LEB128 encoding is too large"
                       : "Unsigned LEB128 encoding is too large");
      capacity *= 2;
      uint8_t *expanded = realloc(octets, capacity);
      if (!expanded)
        panic(isSigned ? "Out of memory encoding signed LEB128"
                       : "Out of memory encoding unsigned LEB128");
      octets = expanded;
    }
    int sign = Integer¸compare(remaining, &Integer¸zero);
    more = isSigned
               ? !((sign == 0 && !(digit & 0x40)) ||
                   (Integer¸compare(remaining, minusOne) == 0 && (digit & 0x40)))
               : sign != 0;
    octets[count++] = (uint8_t)digit | (more ? 0x80 : 0);
  } while (more);
  releaseRC(one);
  releaseRC(minusOne);
  releaseRC(remaining);
  Field *result = Field¸fromOctets(octets, count);
  free(octets);
  return result;
}

static Integer *decodeLEB128(Field *bits, bool isSigned) {
  uint8_t *octets = Field¸toOctets(bits);
  size_t count = bits->length / 8;
  if (!count)
    panic(isSigned ? "Signed LEB128 requires at least one octet"
                   : "Unsigned LEB128 requires at least one octet");
  for (size_t i = 0; i < count; i++) {
    bool continuation = (octets[i] & 0x80) != 0;
    if (continuation != (i + 1 < count))
      panic(isSigned ? "Invalid signed LEB128 termination"
                     : "Invalid unsigned LEB128 termination");
  }
  if (count > 1) {
    uint8_t last = octets[count - 1];
    bool previousSign = (octets[count - 2] & 0x40) != 0;
    if ((!isSigned && last == 0) ||
        (isSigned && ((last == 0 && !previousSign) ||
                      (last == 0x7F && previousSign))))
      panic(isSigned ? "Non-minimal signed LEB128"
                     : "Non-minimal unsigned LEB128");
  }

  Integer *value = Integer¸fromInt64(
      isSigned && (octets[count - 1] & 0x40) ? -1 : 0);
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
Field *encodeUnsignedLEB128(Integer *value) {
  return encodeLEB128(value, false);
}

__attribute__((visibility("default")))
Integer *decodeUnsignedLEB128(Field *bits) {
  return decodeLEB128(bits, false);
}

__attribute__((visibility("default")))
Field *encodeSignedLEB128(Integer *value) {
  return encodeLEB128(value, true);
}

__attribute__((visibility("default")))
Integer *decodeSignedLEB128(Field *bits) {
  return decodeLEB128(bits, true);
}

__attribute__((visibility("default")))
Integer *unsignedLEB128LimitExceeded(void) {
  panic("Unsigned LEB128 exceeds the octet limit");
}

__attribute__((visibility("default")))
Integer *signedLEB128LimitExceeded(void) {
  panic("Signed LEB128 exceeds the octet limit");
}
