#ifndef CLAWR_BITFIELD_FILE_STREAM_H
#define CLAWR_BITFIELD_FILE_STREAM_H

#include "octet_stream.h"

typedef struct BitfieldFileStream clawr¸BitfieldFileInput;
typedef struct BitfieldFileStream clawr¸BitfieldFileOutput;
extern const __type_info clawr¸BitfieldFileInputˇtype;
extern const __type_info clawr¸BitfieldFileOutputˇtype;

/// Opens an owned shared adapter over a binary octet file.
/// Output truncates an existing file. Paths are borrowed.
clawr¸BitfieldFileInput *clawr¸openBitfieldFileInput(String *path);
clawr¸BitfieldFileOutput *clawr¸openBitfieldFileOutput(String *path);

/// Borrows the input and count, returning an owned binary field. The positive
/// count is in lanes; a short result may precede EOF, and empty means EOF.
Field *clawr¸readFileBits˛maxLanes(clawr¸BitfieldFileInput *input,
                                  Integer *maxLanes);

/// Borrows a binary field, buffering incomplete octets between writes.
void clawr¸writeFileBits˛value(clawr¸BitfieldFileOutput *output, Field *value);
void clawr¸closeBitfieldFileInput(clawr¸BitfieldFileInput *input);

/// Panics on an incomplete octet, as does final release of an unclosed output.
void clawr¸closeBitfieldFileOutput(clawr¸BitfieldFileOutput *output);

#endif
