#include "integer_codec.h"
#include <assert.h>
#include <inttypes.h>
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static void check(const char *decimal, const char *expected) {
  Integer *value = Integer¸fromCString(decimal);
  Integer *width = Integer¸fromInt64((int64_t)strlen(expected));
  Field *trits = encodeBalancedTernaryInteger(value, width);
  String *text = Field¸toString(trits);
  if (strcmp(text->data, expected) != 0)
    fprintf(stderr, "%s: expected %s, got %s\n", decimal, expected, text->data);
  assert(strcmp(text->data, expected) == 0);
  String *expectedText = String¸fromCString(expected);
  Field *expectedField = Field¸fromString(FIELD_TERNARY, expectedText);
  assert(Field¸equal(trits, expectedField) == c_true);
  Integer *decoded = decodeBalancedTernaryInteger(trits);
  assert(Field¸equal(trits, expectedField) == c_true);
  String *decodedText = Integer·toStringRC(decoded);
  String *inputText = Integer·toStringRC(value);
  assert(strcmp(decodedText->data, decimal) == 0);
  assert(strcmp(inputText->data, decimal) == 0);
  assert(Integer·toInt64(width) == (int64_t)strlen(expected));
  releaseRC(value);
  releaseRC(width);
  releaseRC(trits);
  releaseRC(text);
  releaseRC(expectedText);
  releaseRC(expectedField);
  releaseRC(decoded);
  releaseRC(decodedText);
  releaseRC(inputText);
}

static void checkFailure(int which, const char *expected) {
  int errors[2];
  assert(pipe(errors) == 0);
  pid_t pid = fork();
  assert(pid >= 0);
  if (!pid) {
    assert(close(errors[0]) == 0);
    assert(dup2(errors[1], STDERR_FILENO) >= 0);
    assert(close(errors[1]) == 0);
    if (which <= 4) {
      Integer *value = Integer¸fromInt64(which == 0 ? 14 : which == 1 ? -14 : 0);
      Integer *width = which == 4
                           ? Integer¸fromCString("18446744073709551616")
                           : Integer¸fromInt64(which == 2 ? 0 : which == 3 ? -1 : 3);
      encodeBalancedTernaryInteger(value, width);
    } else {
      String *text = String¸fromCString(which == 5 ? "" : which == 7 ? "T" : "0");
      Field *field = Field¸fromString(which == 6 ? FIELD_BINARY : FIELD_TERNARY, text);
      if (which == 7)
        field->words[1] = 1;
      decodeBalancedTernaryInteger(field);
    }
    _exit(0);
  }
  assert(close(errors[1]) == 0);
  int status;
  assert(waitpid(pid, &status, 0) == pid);
  assert(WIFEXITED(status) && WEXITSTATUS(status) == 1);
  char actual[160] = {0};
  assert(read(errors[0], actual, sizeof(actual) - 1) > 0);
  assert(strcmp(actual, expected) == 0);
  assert(close(errors[0]) == 0);
}

int main(void) {
  check("0", "0");
  check("-1", "T");
  check("1", "1");
  check("2", "01T");
  check("-2", "0T1");
  check("13", "111");
  check("-13", "TTT");
  check("170141183460469231731687303715884105728",
        "0000101101T0110T001011TT100011T010TT1T0T111T000T1011T1T001T00T1T0T1T0TTT0011T0010T01T");
  check("-170141183460469231731687303715884105728",
        "0000T0TT0T10TT0100T0TT11T000TT10T011T101TTT10001T0TT1T100T1001T101T1011100TT100T010T1");
  check("1234567890123456789012345678901234567890123456789012345678901234567890123456",
        "0000001TTTT1TT1T100T001001T001001T010T0T00111011T11100TT10T11TT1TT1TT0T1TT01TT1T0T1T01T10011TT1100000000101TT1T011TT0101TT0000T10TT00TT1T0TT11T011TT1111110TTT0T01010");
  check("-1234567890123456789012345678901234567890123456789012345678901234567890123456",
        "000000T1111T11T1T00100T00T100T00T10T010100TTT0TT1TTT0011T01TT11T11T1101T110T11T101T10T1T00TT11TT00000000T0T11T10TT110T0T1100001T0110011T1011TT10TT11TTTTTT0111010T0T0");

  int64_t limit = 0;
  for (size_t width = 1; width <= 8; width++) {
    limit = limit * 3 + 1;
    for (int64_t value = -limit; value <= limit; value++) {
      int64_t remaining = value;
      char decimal[32], trits[9];
      snprintf(decimal, sizeof(decimal), "%" PRId64, value);
      trits[width] = '\0';
      for (size_t i = width; i > 0; i--) {
        int64_t digit = remaining % 3;
        remaining /= 3;
        if (digit == 2) {
          digit = -1;
          remaining++;
        } else if (digit == -2) {
          digit = 1;
          remaining--;
        }
        trits[i - 1] = digit == -1 ? 'T' : digit == 1 ? '1' : '0';
      }
      assert(remaining == 0);
      check(decimal, trits);
    }
  }
  const size_t widths[] = {31, 32, 33, 63, 64, 65, 127, 128, 129};
  for (size_t i = 0; i < sizeof(widths) / sizeof(widths[0]); i++) {
    char trits[130];
    memset(trits, '0', widths[i]);
    trits[widths[i] - 1] = '1';
    trits[widths[i]] = '\0';
    check("1", trits);
    trits[widths[i] - 1] = 'T';
    check("-1", trits);
  }
  const struct {
    size_t width;
    const char *positive;
    const char *negative;
  } limits[] = {
      {64, "1716841910146256242328924544640", "-1716841910146256242328924544640"},
      {65, "5150525730438768726986773633921", "-5150525730438768726986773633921"},
      {128, "5895092288869291585760436430706259332839105796137920554548480",
       "-5895092288869291585760436430706259332839105796137920554548480"},
      {129, "17685276866607874757281309292118777998517317388413761663645441",
       "-17685276866607874757281309292118777998517317388413761663645441"},
  };
  for (size_t i = 0; i < sizeof(limits) / sizeof(limits[0]); i++) {
    char trits[130];
    memset(trits, '1', limits[i].width);
    trits[limits[i].width] = '\0';
    check(limits[i].positive, trits);
    memset(trits, 'T', limits[i].width);
    check(limits[i].negative, trits);
  }
  checkFailure(0, "PANIC: Balanced ternary value does not fit the width\n");
  checkFailure(1, "PANIC: Balanced ternary value does not fit the width\n");
  checkFailure(2, "PANIC: Balanced ternary encoding requires a positive width\n");
  checkFailure(3, "PANIC: Field index or count cannot be negative\n");
  checkFailure(4, "PANIC: Field index or count is too large\n");
  checkFailure(5, "PANIC: Balanced ternary decoding requires a nonempty tritfield\n");
  checkFailure(6, "PANIC: Balanced ternary decoding requires a nonempty tritfield\n");
  checkFailure(7, "PANIC: Invalid field lane\n");
  return 0;
}
