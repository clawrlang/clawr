#ifndef BIG_INTEGER_H
#define BIG_INTEGER_H

#include "array.h"
#include "clawr_string.h"
#include "refc.h"
#include "truthvalue.h"
#include <stdlib.h>

#define DIGIT_MAX INT64_MAX
#define DIGIT_MIN -INT64_MAX
#define BASE UINT64_MAX
typedef int64_t digit_t;

/**
 * Integer: A structure for representing arbitrarily large integers.
 *
 * Digits are stored in an array of int64_t. The least significant digit is at
 * index 0 (little-endian order).
 *
 * Uses base 18,446,744,073,709,551,615 (balanced) -- 2^64 - 1. Digits range
 * from -9,223,372,036,854,775,807 to 9,223,372,036,854,775,807. The int64_t
 * value -9,223,372,036,854,775,808 -- INT64_MIN == -2^63 -- is not used.
 * This must be compensated for when detecting overflow/underflow during
 * arithmetic operations.
 */
typedef struct Integer {
  __rc_header header;
  Array *digits;
} Integer;
typedef struct Integerˇproperties {
  Array *digits;
} Integerˇproperties;
extern const __type_info Integerˇtype;

/// @brief The value 0
extern Integer Integer¸zero;

// namespace Integer { func withDigits(digit_t ... digits) -> Integer }
/// @brief Factory method with varargs digits
/// @param count the number of digits
/// @param digits balanced digits in big-endian order
/// @return
Integer *Integer¸withDigits(Array *const digits);

// mutating: func increment(Integer addend)
/// @brief Increment a Integer by another Integer
/// @param self The Integer to be incremented
/// @param addend The Integer to add to the first
void Integer·increment(Integer *const self, Integer *const addend);

// mutating: func decrement(Integer subtrahend)
/// @brief Decrement a Integer by another Integer
/// @param self The Integer to be decremented
/// @param subtrahend The Integer to add to the first
void Integer·decrement(Integer *const self, Integer *const subtrahend);

/// @brief Convert Integer to its decimal representation
/// @param self the integer to convert
/// @return an owned String object
String *Integer·toStringRC(Integer *self);

/// @brief Parse a decimal string into an Integer (owned result)
/// @param str the String* containing the decimal representation
/// @return an owned Integer object
Integer *Integer¸fromStringRC(String *str);

/// @brief Create an Integer from a machine integer (owned result)
Integer *Integer¸fromInt64(int64_t value);

/// @brief Convert an Integer to a machine integer. Panics if it does not fit.
int64_t Integer·toInt64(Integer *self);

/// @brief Parse a decimal C string into an Integer (owned result)
/// @param str decimal representation as C string
/// @return an owned Integer object
Integer *Integer¸fromCString(const char *str);

/// @brief Compatibility wrapper returning a caller-owned C string.
/// Prefer Integer·toStringRC for new code.
/// @param self the integer to convert
/// @return the decimal representation
const char *Integer·toString(Integer *self);

// mutating: func toggleSign()
void Integer·toggleSign(Integer *const self);

void printDigits(Integer *integer);

/// @brief Divide in place, truncating toward zero and returning the remainder.
/// The remainder has the dividend's sign and magnitude less than the divisor.
/// Panics on division by zero.
digit_t Integer·divide(Integer *dividend, digit_t divisor);

/// @brief Add two integers, returning a new owned result
Integer *Integer¸add(Integer *left, Integer *right);

/// @brief Subtract right from left, returning a new owned result
Integer *Integer¸subtract(Integer *left, Integer *right);

/// @brief Multiply two integers using grade-school algorithm
Integer *Integer¸multiply(Integer *left, Integer *right);

/// @brief Divide dividend by divisor (truncated toward zero), returning
/// quotient. Panics on division by zero.
Integer *Integer¸divide(Integer *dividend, Integer *divisor);

/// @brief Divide rounding towards negative infinity (ADR-023), returning the
/// quotient. Panics on division by zero.
Integer *Integer¸floorDivide(Integer *dividend, Integer *divisor);

/// @brief Remainder matching Integer¸floorDivide: n - floor(n / d) * d.
/// Panics on division by zero.
Integer *Integer¸modulus(Integer *dividend, Integer *divisor);

/// @brief Raise base to a non-negative integer exponent using binary
/// exponentiation. Panics if exponent is negative.
Integer *Integer¸power(Integer *base, Integer *exponent);

/// @brief Compare two integers. Returns -1 if left < right, 0 if equal, 1 if
/// left > right.
int Integer¸compare(Integer *left, Integer *right);

truthvalue_t Integer¸eq(Integer *left, Integer *right);
truthvalue_t Integer¸ne(Integer *left, Integer *right);
truthvalue_t Integer¸lt(Integer *left, Integer *right);
truthvalue_t Integer¸le(Integer *left, Integer *right);
truthvalue_t Integer¸gt(Integer *left, Integer *right);
truthvalue_t Integer¸ge(Integer *left, Integer *right);

#endif // BIG_INTEGER_H
