#ifndef CLAWR_UTF8_CODEC_H
#define CLAWR_UTF8_CODEC_H

#include "fields.h"

/// Borrows a string and returns an owned MSB-first binary field of UTF-8 octets.
/// Invalid UTF-8 in the reference runtime's string representation panics.
Field *encodeUTF8Text(String *text);

/// Borrows an octet-aligned binary field and returns an owned string.
/// Invalid UTF-8 or an invalid field panics; no replacement characters are added.
String *decodeUTF8Text(Field *bits);

#endif
