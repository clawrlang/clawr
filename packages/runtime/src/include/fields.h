#ifndef CLAWR_FIELDS_H
#define CLAWR_FIELDS_H

#include "clawr_string.h"
#include "integer.h"
#include "lanes.h"
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef enum {
  FIELD_BINARY,
  FIELD_TERNARY,
} FieldKind;

/// @brief Reference-counted field with lanes in displayed sequence order.
/// Binary lanes contain c_false or c_true; ternary lanes also allow
/// c_ambiguous. Storage uses packed 64-lane words from lanes.h, with one bit
/// plane for binary fields and two for ternary fields. APIs borrow non-NULL
/// inputs and never mutate them. Constructors and transformations return owned
/// results to release with releaseRC. Allocation failures panic; callers must
/// preserve valid kind and lane values.
typedef struct Field {
  __rc_header header;
  FieldKind kind;
  size_t length;
  /// @brief Low words first; bit 0 of word 0 is the rightmost displayed lane.
  /// Each plane has ceil(length / 64) words. Ternary x0 words precede x1
  /// words; unused high bits are always zero.
  /// This internal layout does not define language indexing or a wire format.
  BinaryWord words[];
} Field;

typedef struct Fieldˇproperties {
  FieldKind kind;
  size_t length;
} Fieldˇproperties;

extern const __type_info Fieldˇtype;

/// @brief Returns an owned field parsed in sequence order; empty strings are
/// valid. Binary accepts 0/1 (false/true); ternary accepts T/0/1
/// (false/ambiguous/true). Panics on NULL, an invalid kind, an invalid symbol,
/// or excessive length.
Field *Field¸fromString(FieldKind kind, const String *value);

/// @brief Returns an owned string using the constructor's lane symbols.
/// Panics on NULL or an invalid lane; this is not a wire-format encoding.
String *Field¸toString(const Field *field);

/// @brief Decodes length octets MSB-first into an owned binary field.
/// The first octet supplies the first eight displayed lanes. Empty input is
/// valid. Borrows non-NULL data; panics on excessive size or allocation failure.
Field *Field¸fromOctets(const uint8_t *data, size_t length);

/// @brief Encodes a binary field MSB-first into a caller-owned malloc buffer.
/// Its octet count is field->length / 8. Empty fields return a freeable buffer.
/// Panics on NULL, non-binary fields, non-multiples of eight lanes, or allocation
/// failure. Never exposes storage words or adds padding.
uint8_t *Field¸toOctets(const Field *field);

/// Interleaved (x1, x0) pairs: false 00, ambiguous 01, true 11; 10 is invalid.
/// Borrow inputs and return owned fields. Empty fields are valid. Decoding
/// requires a binary field with an even number of lanes; neither adds padding.
Field *encodeInterleavedTritPairs(Field *value);
Field *decodeInterleavedTritPairs(Field *bits);

/// @brief Returns c_true iff kind, length, and ordered lanes match; else
/// c_false. Different kinds or lengths are unequal. Panics on NULL.
truthvalue_t Field¸equal(const Field *left, const Field *right);

/// @brief Returns the lane at a zero-based displayed-sequence index.
/// Panics on NULL or index >= length.
truthvalue_t Field¸lane(const Field *field, size_t index);

/// @brief Returns an owned slice of length lanes starting at displayed index
/// start. An empty slice at the end is valid. Panics on NULL or out-of-bounds
/// start/length; never clamps or pads.
Field *Field¸slice(const Field *field, size_t start, size_t length);

/// @brief Returns an owned field with left's lanes followed by right's.
/// Panics on NULL, unequal kinds, excessive length, or allocation failure.
Field *Field¸concat(const Field *left, const Field *right);

/// @brief Converts a lane index or count to a storage size.
/// Panics on negative or unrepresentable values; never truncates or saturates.
size_t Field¸sizeInt64(int64_t value);

/// @brief Like Field¸sizeInt64 for a borrowed arbitrary-precision integer.
/// Also panics on NULL.
size_t Field¸sizeInteger(Integer *value);

/// @brief Returns an owned lane-wise negation, preserving kind and length.
/// False and true exchange; ambiguous is unchanged. Panics on NULL.
Field *Field¸not(const Field *field);

/// @brief Returns owned lane-wise AND (minimum under false < ambiguous < true).
/// Panics on NULL or unequal operand kinds or lengths.
Field *Field¸and (const Field *left, const Field *right);

/// @brief Returns owned lane-wise OR (maximum under false < ambiguous < true).
/// Panics on NULL or unequal operand kinds or lengths.
Field *Field¸or (const Field *left, const Field *right);

/// @brief Returns owned binary lane-wise XOR (true where the lanes differ).
/// Panics on NULL, non-binary operands, or unequal lengths.
Field *Field¸xor (const Field *left, const Field *right);

/// @brief Returns owned ternary adjustment of left towards each right lane.
/// False/true controls move one step towards that extreme without wrapping;
/// ambiguous controls leave the lane unchanged.
/// Panics on NULL, non-ternary operands, or unequal lengths.
Field *Field¸adjust(const Field *left, const Field *right);

/// @brief Returns owned ternary state rotation, not lane-position rotation.
/// True controls cycle false->ambiguous->true->false; false controls reverse
/// the cycle; ambiguous controls leave the lane unchanged.
/// Panics on NULL, non-ternary operands, or unequal lengths.
Field *Field¸rotateStates(const Field *left, const Field *right);

/// @brief Returns owned ternary modulation by each right lane.
/// False controls negate, true controls preserve, and ambiguous controls
/// produce ambiguous. Panics on NULL, non-ternary operands, or unequal lengths.
Field *Field¸modulate(const Field *left, const Field *right);

/// @brief Returns an owned shift preserving kind and length, filling with
/// false. If left is true, lanes move towards lower indices; otherwise towards
/// higher. Counts >= length fill the entire field; empty fields remain empty.
/// Panics on NULL.
Field *Field¸shift(const Field *field, size_t count, bool left);

/// @brief Like Field¸shift with a signed count; negative counts panic.
Field *Field¸shiftInt64(const Field *field, int64_t count, bool left);

/// @brief Like Field¸shift with a borrowed arbitrary-precision count.
/// Panics on NULL or negative counts. Large counts fill the field with false.
Field *Field¸shiftInteger(const Field *field, Integer *count, bool left);

/// @brief Panics on NULL or a length mismatch, otherwise returns the same
/// pointer. Does not allocate, retain, or release; ownership is unchanged.
Field *Field¸ensureLength(Field *field, size_t length);

/// @brief Returns the lane count as an owned Integer. Panics on NULL.
Integer *Field¸length(const Field *field);

#endif
