// Loaded only by the benchmark child. Include process startup in CPU totals.
process.once('exit', () => {
  const usage = process.cpuUsage(),
    cpuMs = (usage.user + usage.system) / 1000;
  const seconds = process.uptime();
  const round = (n) => Math.round(n * 100) / 100;
  console.log(
    JSON.stringify({
      seconds: round(seconds),
      cpuMs: round(cpuMs),
      oneCorePercent: round(cpuMs / (seconds * 10)),
      peakMiB: round(process.resourceUsage().maxRSS / 1024),
      endMiB: round(process.memoryUsage.rss() / 1048576),
    }),
  );
});
