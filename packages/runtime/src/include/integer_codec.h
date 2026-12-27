#ifndef CLAWR_INTEGER_CODEC_H
#define CLAWR_INTEGER_CODEC_H

#include "fields.h"

/// Borrow inputs and return owned results. Width must be positive, the value
/// non-negative and representable, and decoded fields binary and nonempty.
Field *encodeUnsignedBinaryInteger(Integer *value, Integer *width);
Integer *decodeUnsignedBinaryInteger(Field *bits);

/// Signed two's-complement equivalent; values must fit the given width.
Field *encodeTwosComplementBinaryInteger(Integer *value, Integer *width);
Integer *decodeTwosComplementBinaryInteger(Field *bits);

/// Balanced ternary uses false = -1, ambiguous = 0, true = +1.
/// Width must be positive and the value must fit; decoding requires a
/// nonempty ternary field. Inputs are borrowed and results are owned.
Field *encodeBalancedTernaryInteger(Integer *value, Integer *width);
Integer *decodeBalancedTernaryInteger(Field *trits);

/// Canonical unsigned LEB128, using MSB-first binary octets. Decoding consumes
/// exactly one nonempty encoding; malformed or non-minimal encodings panic.
Field *encodeUnsignedLEB128(Integer *value);
Integer *decodeUnsignedLEB128(Field *bits);
Integer *unsignedLEB128LimitExceeded(void);

/// Canonical signed LEB128 with the same ownership and termination rules.
Field *encodeSignedLEB128(Integer *value);
Integer *decodeSignedLEB128(Field *bits);
Integer *signedLEB128LimitExceeded(void);

#endif
