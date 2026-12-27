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
