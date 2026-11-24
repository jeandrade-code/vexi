async function requestJSON(url, options = {}, timeout = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }

    if (!response.ok) {
      const errorMessage = data?.error?.message || data?.error || data?.message || `HTTP ${response.status}`;
      throw new Error(`HTTP ${response.status}: ${errorMessage}`);
    }

    return data;
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error(`Timeout después de ${timeout / 1000}s`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { requestJSON };
