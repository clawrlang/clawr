#ifndef CLAWR_INTEGER_CODEC_H
#define CLAWR_INTEGER_CODEC_H

#include "fields.h"

/// Borrow inputs and return owned results. Width must be positive, the value
/// non-negative and representable, and decoded fields binary and nonempty.
Field *encodeUnsignedBinaryInteger(Integer *value, Integer *width);
Integer *decodeUnsignedBinaryInteger(Field *bits);

#endif
