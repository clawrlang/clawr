#ifndef CLAWR_SINGLE_BYTE_CODEC_H
#define CLAWR_SINGLE_BYTE_CODEC_H

#include "fields.h"

/// Borrow inputs and return owned values; invalid or unrepresentable input panics.
Field *encodeASCIIText(String *text);
String *decodeASCIIText(Field *bits);
Field *encodeLatin1Text(String *text);
String *decodeLatin1Text(Field *bits);

#endif
