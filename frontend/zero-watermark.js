/* Zhou et al. 2025 凸包分层零水印（zero-watermarking for vector geographic data）
 *
 * 参考：Zhou et al., Computers & Geosciences 196 (2025) 105861，
 *       "zero-watermarking for vector geographic point data based on convex layers"。
 * 这里是把作者 MATLAB 实现里记录的算法搬到浏览器：
 *
 *   1. 把矢量数据的全部顶点当作平面点集（线、面都取顶点）；
 *   2. 洋葱式剥离：反复求凸包，记下每层凸包的顶点数 q_k 和面积 a_k，剥掉凸包顶点；
 *      剩不到 3 个点或剩余点共线时停止，共得 h 层；
 *   3. v_k = n − Σq_1..q_k（该层包住的点数），s_k = v_k / a_k（点密度）；
 *   4. 水印 w_i = 1 (若 s_i < s_{i+1}) 否则 0，长度 l = h − 1。
 *
 * 注意：这是"零水印"——不往数据里写任何东西，只从几何结构导出一串指纹；
 * 数据被改动（增删点、挪位置）后重新提取会得到不同的 bit 串，就能据此核验。
 */
(function (root) {
  function cross(o, a, b) {
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  }

  // 单调链凸包：和 Qhull 一样只保留极点，共线的中间点不算凸包顶点
  function convexHull(points) {
    const pts = points.slice().sort((p, q) => (p[0] - q[0]) || (p[1] - q[1]));
    const n = pts.length;
    if (n <= 2) return pts;
    const lower = [];
    for (let i = 0; i < n; i += 1) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pts[i]) <= 0) lower.pop();
      lower.push(pts[i]);
    }
    const upper = [];
    for (let i = n - 1; i >= 0; i -= 1) {
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pts[i]) <= 0) upper.pop();
      upper.push(pts[i]);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function ringArea(ring) {
    let sum = 0;
    for (let i = 0; i < ring.length - 1; i += 1) {
      sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    }
    return Math.abs(sum) / 2;
  }

  function isCollinear(points) {
    if (points.length < 2) return true;
    const p0 = points[0];
    const last = points[points.length - 1];
    for (let i = 1; i < points.length; i += 1) {
      if (cross(p0, last, points[i]) !== 0) return false;
    }
    return true;
  }

  function convexLayers(points, limit) {
    let current = points.slice();
    const q = [], a = [];
    const maxLayers = limit || 4000;
    while (q.length < maxLayers) {
      const hull = convexHull(current);
      if (hull.length < 3) break;
      q.push(hull.length);
      a.push(ringArea(hull.concat([hull[0]])));
      const drop = new Set(hull.map(p => p[0] + "," + p[1]));
      current = current.filter(p => !drop.has(p[0] + "," + p[1]));
      if (current.length <= 2 || isCollinear(current)) break;
    }
    return { n: points.length, q, a };
  }

  function convexLayerWatermark(points, limit) {
    const { n, q, a } = convexLayers(points, limit);
    if (q.length < 2) return { bits: [], layers: q.length, q, a };
    let removed = 0;
    const density = [];
    for (let i = 0; i < q.length; i += 1) {
      removed += q[i];
      const enclosed = n - removed;
      density.push(a[i] > 0 ? enclosed / a[i] : 0);
    }
    const bits = [];
    for (let i = 0; i < density.length - 1; i += 1) bits.push(density[i] < density[i + 1] ? 1 : 0);
    return { bits, layers: q.length, q, a, density };
  }

  // 从 GeoJSON 里取全部顶点，坐标按 1e-6 取整去重（和构建时的口径一致）
  function extractPoints(geojson) {
    const seen = new Set();
    const points = [];
    const walk = (coords) => {
      if (typeof coords[0] === "number") {
        const x = Math.round(coords[0] * 1e6) / 1e6;
        const y = Math.round(coords[1] * 1e6) / 1e6;
        const key = x + "," + y;
        if (!seen.has(key)) { seen.add(key); points.push([x, y]); }
        return;
      }
      for (const child of coords) walk(child);
    };
    for (const feature of geojson.features || []) {
      if (feature.geometry) walk(feature.geometry.coordinates);
    }
    return points;
  }

  // 论文里的相似度：min(l, l') 长度上的归一化相关（NC）
  function normalizedCorrelation(a, b) {
    const len = Math.min(a.length, b.length);
    if (!len) return 0;
    let ma = 0, mb = 0;
    for (let i = 0; i < len; i += 1) { ma += a[i]; mb += b[i]; }
    ma /= len; mb /= len;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < len; i += 1) {
      const x = a[i] - ma, y = b[i] - mb;
      num += x * y; da += x * x; db += y * y;
    }
    if (!da || !db) return a.slice(0, len).every((v, i) => v === b[i]) ? 1 : 0;
    return num / Math.sqrt(da * db);
  }

  function bitsToHex(bits) {
    let hex = "";
    for (let i = 0; i < bits.length; i += 4) {
      let v = 0;
      for (let k = 0; k < 4; k += 1) v = (v << 1) | (bits[i + k] || 0);
      hex += v.toString(16);
    }
    return hex;
  }

  const api = { convexHull, convexLayers, convexLayerWatermark, extractPoints, normalizedCorrelation, bitsToHex };
  root.ConvexWatermark = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
