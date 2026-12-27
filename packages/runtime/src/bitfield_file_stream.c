#include "bitfield_file_stream.h"
#include "panic.h"

struct BitfieldFileStream {
  __rc_header header;
  struct OctetFileStream *octets;
  Field *pending;
  bool closed;
};

typedef struct {
  struct OctetFileStream *octets;
  Field *pending;
  bool closed;
} BitfieldFileStreamProperties;

static void releaseInput(void *self) {
  struct BitfieldFileStream *stream = self;
  releaseRC(stream->pending);
  releaseRC(stream->octets);
}

static void releaseOutput(void *self) {
  struct BitfieldFileStream *stream = self;
  if (!stream->closed && stream->pending->length)
    panic("Incomplete final octet in bitfield file output");
  releaseInput(self);
}

static void rejectCopy(void *self) {
  (void)self;
  panic("Lane streams cannot be copied");
}

__attribute__((visibility("default")))
const __type_info clawr¸BitfieldFileInputˇtype = {
    .data_type = {.size = sizeof(clawr¸BitfieldFileInput),
                  .retain_nested_properties = rejectCopy,
                  .release_nested_properties = releaseInput},
};

__attribute__((visibility("default")))
const __type_info clawr¸BitfieldFileOutputˇtype = {
    .data_type = {.size = sizeof(clawr¸BitfieldFileOutput),
                  .retain_nested_properties = rejectCopy,
                  .release_nested_properties = releaseOutput},
};

static struct BitfieldFileStream *newStream(struct OctetFileStream *octets,
                                             const __type_info *type) {
  const uint8_t empty = 0;
  Field *pending = Field¸fromOctets(&empty, 0);
  return _alloc_init_rc_structure(
      type, 0, __rc_SHARED,
      &(BitfieldFileStreamProperties){.octets = octets, .pending = pending},
      sizeof(BitfieldFileStreamProperties));
}

static void requireOpen(struct BitfieldFileStream *stream,
                        const __type_info *type) {
  if (!stream || stream->header.is_a != type)
    panic("Invalid lane stream handle");
  if (stream->closed)
    panic("Lane stream is closed");
}

__attribute__((visibility("default")))
clawr¸BitfieldFileInput *clawr¸openBitfieldFileInput(String *path) {
  return newStream(clawr¸openOctetInput(path), &clawr¸BitfieldFileInputˇtype);
}

__attribute__((visibility("default")))
clawr¸BitfieldFileOutput *clawr¸openBitfieldFileOutput(String *path) {
  return newStream(clawr¸openOctetOutput(path), &clawr¸BitfieldFileOutputˇtype);
}

__attribute__((visibility("default")))
Field *clawr¸readFileBits˛maxLanes(clawr¸BitfieldFileInput *input,
                                  Integer *maxLanes) {
  requireOpen(input, &clawr¸BitfieldFileInputˇtype);
  size_t maximum = Field¸sizeInteger(maxLanes);
  if (!maximum)
    panic("Lane read count must be positive");
  if (!input->pending->length) {
    size_t octets = maximum / 8 + (maximum % 8 != 0);
    if (octets > 4096)
      octets = 4096;
    Integer *count = Integer¸fromInt64((int64_t)octets);
    Field *read = clawr¸readOctets˛count(input->octets, count);
    releaseRC(count);
    releaseRC(input->pending);
    input->pending = read;
  }
  size_t length = input->pending->length;
  if (length > maximum)
    length = maximum;
  Field *result = Field¸slice(input->pending, 0, length);
  Field *remaining = Field¸slice(input->pending, length,
                                 input->pending->length - length);
  releaseRC(input->pending);
  input->pending = remaining;
  return result;
}

__attribute__((visibility("default")))
void clawr¸writeFileBits˛value(clawr¸BitfieldFileOutput *output, Field *value) {
  requireOpen(output, &clawr¸BitfieldFileOutputˇtype);
  if (!value || value->kind != FIELD_BINARY)
    panic("Lane stream requires a matching field kind");
  if (!value->length)
    return;
  Field *combined = Field¸concat(output->pending, value);
  size_t complete = combined->length - combined->length % 8;
  if (complete) {
    Field *octets = Field¸slice(combined, 0, complete);
    clawr¸writeOctets˛value(output->octets, octets);
    releaseRC(octets);
  }
  Field *remaining = Field¸slice(combined, complete, combined->length - complete);
  releaseRC(combined);
  releaseRC(output->pending);
  output->pending = remaining;
}

__attribute__((visibility("default")))
void clawr¸closeBitfieldFileInput(clawr¸BitfieldFileInput *input) {
  requireOpen(input, &clawr¸BitfieldFileInputˇtype);
  input->closed = true;
  clawr¸closeOctetInput(input->octets);
}

__attribute__((visibility("default")))
void clawr¸closeBitfieldFileOutput(clawr¸BitfieldFileOutput *output) {
  requireOpen(output, &clawr¸BitfieldFileOutputˇtype);
  if (output->pending->length)
    panic("Incomplete final octet in bitfield file output");
  output->closed = true;
  clawr¸closeOctetOutput(output->octets);
}
