#include <chrono>
#include <cstdlib>
#include <fstream>

#include "Test.h"

namespace fp::test {

std::vector<Case>& registry() { static std::vector<Case> cases; return cases; }
int failures = 0;

std::string dataPath(const char* name) {
  const char* dir = std::getenv("FP_TEST_DATA");
  return std::string(dir ? dir : FP_TEST_DATA_DIR) + "/" + name;
}

std::vector<uint8_t> readFile(const std::string& path) {
  std::ifstream in(path, std::ios::binary);
  return std::vector<uint8_t>((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
}

}

int main() {
  using namespace fp::test;
  int ran = 0;
  for (const Case& c : registry()) {
    const int before = failures;
    const auto t0 = std::chrono::steady_clock::now();
    c.fn();
    const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    std::printf("%s %s (%.1f ms)\n", failures == before ? "ok  " : "FAIL", c.name, ms);
    ++ran;
  }
  std::printf("%d tests, %d failed checks\n", ran, failures);
  return failures == 0 ? 0 : 1;
}
