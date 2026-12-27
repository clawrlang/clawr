#include "integer.h"
#include <assert.h>
#include <limits.h>
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static void decimal128(__int128 value, char *out) {
  char reversed[40];
  size_t count = 0, index = 0;
  if (value < 0) {
    out[index++] = '-';
    value = -value;
  }
  do {
    reversed[count++] = (char)('0' + value % 10);
    value /= 10;
  } while (value);
  while (count)
    out[index++] = reversed[--count];
  out[index] = '\0';
}

static void check(__int128 dividend, digit_t divisor) {
  char input[42], divisorText[42], quotientText[42], floorText[42], modText[42];
  decimal128(dividend, input);
  decimal128(divisor, divisorText);
  __int128 quotient = dividend / (__int128)divisor;
  __int128 remainder = dividend % (__int128)divisor;
  __int128 floor = quotient;
  __int128 modulus = remainder;
  if (remainder && ((remainder < 0) != (divisor < 0))) {
    floor--;
    modulus += divisor;
  }
  decimal128(quotient, quotientText);
  decimal128(floor, floorText);
  decimal128(modulus, modText);

  Integer *original = Integer¸fromCString(input);
  Integer *mutable = retainRC(original);
  mutateRC(mutable);
  digit_t actualRemainder = Integer·divide(mutable, divisor);
  Integer *expected = Integer¸fromCString(quotientText);
  assert(Integer¸compare(mutable, expected) == 0);
  assert(actualRemainder == remainder);
  String *originalText = Integer·toStringRC(original);
  assert(strcmp(originalText->data, input) == 0);
  releaseRC(originalText);
  releaseRC(mutable);

  Integer *d = Integer¸fromCString(divisorText);
  Integer *q = Integer¸divide(original, d);
  assert(Integer¸compare(q, expected) == 0);
  releaseRC(q);
  releaseRC(expected);
  expected = Integer¸fromCString(floorText);
  q = Integer¸floorDivide(original, d);
  assert(Integer¸compare(q, expected) == 0);
  releaseRC(q);
  releaseRC(expected);
  expected = Integer¸fromCString(modText);
  Integer *r = Integer¸modulus(original, d);
  assert(Integer¸compare(r, expected) == 0);
  releaseRC(r);
  releaseRC(expected);
  releaseRC(d);
  releaseRC(original);
}

static void checkLarge(const char *magnitude, digit_t divisor,
                       const char *quotient, digit_t remainder) {
  for (int negativeDividend = 0; negativeDividend <= 1; negativeDividend++) {
    for (int negativeDivisor = 0; negativeDivisor <= 1; negativeDivisor++) {
      char input[180], expectedText[180];
      snprintf(input, sizeof(input), "%s%s", negativeDividend ? "-" : "", magnitude);
      snprintf(expectedText, sizeof(expectedText), "%s%s",
               negativeDividend != negativeDivisor ? "-" : "", quotient);
      Integer *value = Integer¸fromCString(input);
      Integer *original = retainRC(value);
      mutateRC(value);
      digit_t actual = Integer·divide(value, negativeDivisor ? -divisor : divisor);
      Integer *expected = Integer¸fromCString(expectedText);
      assert(Integer¸compare(value, expected) == 0);
      assert(actual == (negativeDividend ? -remainder : remainder));
      Integer *d = Integer¸fromInt64(negativeDivisor ? -divisor : divisor);
      Integer *q = Integer¸divide(original, d);
      assert(Integer¸compare(q, expected) == 0);
      releaseRC(q);
      Integer *floorExpected = retainRC(expected);
      if (remainder && negativeDividend != negativeDivisor) {
        Integer *one = Integer¸fromInt64(1);
        mutateRC(floorExpected);
        Integer·decrement(floorExpected, one);
        releaseRC(one);
      }
      q = Integer¸floorDivide(original, d);
      assert(Integer¸compare(q, floorExpected) == 0);
      releaseRC(q);
      releaseRC(floorExpected);
      digit_t mod = negativeDividend ? -remainder : remainder;
      if (remainder && negativeDividend != negativeDivisor)
        mod += negativeDivisor ? -divisor : divisor;
      Integer *modExpected = Integer¸fromInt64(mod);
      Integer *r = Integer¸modulus(original, d);
      assert(Integer¸compare(r, modExpected) == 0);
      releaseRC(r);
      releaseRC(modExpected);
      releaseRC(d);
      String *inputAfter = Integer·toStringRC(original);
      assert(strcmp(inputAfter->data, input) == 0);
      releaseRC(inputAfter);
      releaseRC(expected);
      releaseRC(original);
      releaseRC(value);
    }
  }
}

static void checkDecimalSamples(void) {
  const digit_t divisors[] = {2, 3, 7, 10, 128, 1000000000000000000LL, DIGIT_MAX};
  uint64_t state = UINT64_C(0x9E3779B97F4A7C15);
  for (size_t sample = 0; sample < 30; sample++) {
    char input[160];
    size_t length = 40 + sample * 4;
    for (size_t i = 0; i < length; i++) {
      state = state * UINT64_C(6364136223846793005) + 1;
      input[i] = (char)('0' + (state >> 32) % 10);
    }
    if (input[0] == '0')
      input[0] = '1';
    input[length] = '\0';
    for (size_t d = 0; d < sizeof(divisors) / sizeof(divisors[0]); d++) {
      char quotient[160];
      unsigned __int128 remainder = 0;
      size_t count = 0;
      for (size_t i = 0; i < length; i++) {
        remainder = remainder * 10 + (unsigned)(input[i] - '0');
        unsigned digit = (unsigned)(remainder / (uint64_t)divisors[d]);
        remainder %= (uint64_t)divisors[d];
        if (digit || count)
          quotient[count++] = (char)('0' + digit);
      }
      if (!count)
        quotient[count++] = '0';
      quotient[count] = '\0';
      checkLarge(input, divisors[d], quotient, (digit_t)remainder);
    }
  }
}

static void checkZeroDivisor(void) {
  for (int which = 0; which < 2; which++) {
    pid_t pid = fork();
    assert(pid >= 0);
    if (!pid) {
      assert(freopen("/dev/null", "w", stderr));
      Integer *value = Integer¸fromInt64(42);
      if (which == 0)
        Integer·divide(value, 0);
      else
        Integer¸divide(value, &Integer¸zero);
      _exit(0);
    }
    int status;
    assert(waitpid(pid, &status, 0) == pid);
    assert(WIFEXITED(status) && WEXITSTATUS(status) == 1);
  }
}

int main(void) {
  const digit_t limbs[] = {DIGIT_MIN, -DIGIT_MAX / 2, -2, -1, 0,
                           1, 2, DIGIT_MAX / 2, DIGIT_MAX};
  const digit_t divisors[] = {INT64_MIN, DIGIT_MIN, -1000000000000000000LL,
                              -128, -10, -3, -2, -1, 1, 2, 3, 10, 128,
                              1000000000000000000LL, DIGIT_MAX};
  for (size_t high = 0; high < sizeof(limbs) / sizeof(limbs[0]); high++)
    for (size_t low = 0; low < sizeof(limbs) / sizeof(limbs[0]); low++)
      for (size_t d = 0; d < sizeof(divisors) / sizeof(divisors[0]); d++)
        check((__int128)limbs[high] * (__int128)BASE + limbs[low], divisors[d]);

  checkLarge("233389826420396751346621815796823191", 3,
             "77796608806798917115540605265607730", 1);
  checkLarge("170141183460469231731687303715884105728", 3,
             "56713727820156410577229101238628035242", 2);
  checkLarge("1234567890123456789012345678901234567890123456789012345678901234567890123456",
             10, "123456789012345678901234567890123456789012345678901234567890123456789012345", 6);
  checkLarge("1234567890123456789012345678901234567890123456789012345678901234567890123456",
             DIGIT_MAX, "133852118855269738367861774505261500298754351593967715529",
             3424197150642716553LL);
  checkDecimalSamples();
  checkZeroDivisor();
  return 0;
}
