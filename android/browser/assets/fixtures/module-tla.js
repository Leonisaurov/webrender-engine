const awaitedValue = await Promise.resolve("Aurora");
document.getElementById("top-level-await-result").textContent =
  "AURORA_MODULE_TLA_OK " + awaitedValue;
