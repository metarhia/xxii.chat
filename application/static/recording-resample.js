const sampled = (plane, from, step, count, before = 0) => {
  const last = plane.length - 1;
  const result = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const point = from + i * step;
    const index = Math.floor(point);
    const left = index < 0 ? before : plane[index];
    const right = plane[Math.min(index + 1, last)];
    result[i] = left + (right - left) * (point - index);
  }
  return result;
};

const stretched = (planes, extra) => {
  const count = planes[0].length + extra;
  const step = (planes[0].length - 1) / Math.max(1, count - 1);
  return planes.map((plane) => sampled(plane, 0, step, count));
};

const resamplerOf = (from, to) => {
  if (from === to) return (planes) => planes;
  const step = from / to;
  let position = 0;
  let last = [];
  return (planes) => {
    const size = planes[0].length;
    if (!size) return planes;
    const count = Math.max(0, Math.floor((size - 1 - position) / step) + 1);
    const output = planes.map((plane, channel) =>
      sampled(plane, position, step, count, last[channel]),
    );
    position += count * step - size;
    last = planes.map((plane) => plane[size - 1]);
    return output;
  };
};

export { stretched, resamplerOf };
