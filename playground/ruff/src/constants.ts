import schema from "../../../ruff.schema.json" with { type: "json" };

// The default enum validation message lists every rule selector (over 2,000).
export const RUFF_SCHEMA = {
  ...schema,
  definitions: {
    ...schema.definitions,
    RuleSelector: {
      ...schema.definitions.RuleSelector,
      errorMessage:
        "Unknown rule selector. Use completions to see the available rules.",
    },
  },
};

// Leave lint.select unset so Ruff picks the default rules for the active preview mode.
export const DEFAULT_SETTINGS = `preview = false
line-length = 88

[lint]
extend-select = []
ignore = []

[format]
quote-style = "double"
indent-style = "space"
`;

export const DEFAULT_PYTHON_SOURCE =
  "import os\n" +
  "\n" +
  "# Define a function that takes an integer n and returns the nth number in the Fibonacci\n" +
  "# sequence.\n" +
  "def fibonacci(n):\n" +
  '    """Compute the nth number in the Fibonacci sequence."""\n' +
  "    x = 1\n" +
  "    if n == 0:\n" +
  "        return 0\n" +
  "    elif n == 1:\n" +
  "        return 1\n" +
  "    else:\n" +
  "        return fibonacci(n - 1) + fibonacci(n - 2)\n" +
  "\n" +
  "\n" +
  "# Use a for loop to generate and print the first 10 numbers in the Fibonacci sequence.\n" +
  "for i in range(10):\n" +
  "    print(fibonacci(i))\n" +
  "\n" +
  "# Output:\n" +
  "# 0\n" +
  "# 1\n" +
  "# 1\n" +
  "# 2\n" +
  "# 3\n" +
  "# 5\n" +
  "# 8\n" +
  "# 13\n" +
  "# 21\n" +
  "# 34\n";
