#pragma once

#include <cstdint>
#include <cstdio>
#include <functional>
#include <string>
#include <vector>

namespace fp::test {

struct Case { const char* name; std::function<void()> fn; };
std::vector<Case>& registry();
extern int failures;
std::string dataPath(const char* name);
std::vector<uint8_t> readFile(const std::string& path);

struct Register { Register(const char* name, std::function<void()> fn) { registry().push_back({name, std::move(fn)}); } };

}

#define FP_CONCAT2(a, b) a##b
#define FP_CONCAT(a, b) FP_CONCAT2(a, b)
#define TEST_CASE(name) \
  static void FP_CONCAT(test_fn_, __LINE__)(); \
  static ::fp::test::Register FP_CONCAT(test_reg_, __LINE__)(name, FP_CONCAT(test_fn_, __LINE__)); \
  static void FP_CONCAT(test_fn_, __LINE__)()
#define CHECK(cond) do { if (!(cond)) { std::printf("  FAILED %s:%d: %s\n", __FILE__, __LINE__, #cond); ++::fp::test::failures; } } while (0)
#define REQUIRE(cond) do { if (!(cond)) { std::printf("  FAILED %s:%d: %s\n", __FILE__, __LINE__, #cond); ++::fp::test::failures; return; } } while (0)
