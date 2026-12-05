/** DOMMatrix/DOMPoint bindings implemented in the page's isolated JS realm. */
export const DOM_MATRIX_API_SOURCE = String.raw`
(() => {
  const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const MATRIX_NAMES = [];
  for (let column = 1; column <= 4; column++) for (let row = 1; row <= 4; row++) {
    MATRIX_NAMES.push('m' + column + row);
  }
  const ALIASES = { a: 'm11', b: 'm12', c: 'm21', d: 'm22', e: 'm41', f: 'm42' };
  const indexOf = name => {
    const match = /^m([1-4])([1-4])$/.exec(name);
    return match ? (Number(match[1]) - 1) * 4 + Number(match[2]) - 1 : -1;
  };
  const number = value => {
    return +value;
  };
  const is2DMatrix = matrix =>
    matrix[2] === 0 && matrix[3] === 0 && matrix[6] === 0 && matrix[7] === 0 &&
    matrix[8] === 0 && matrix[9] === 0 && matrix[11] === 0 && matrix[14] === 0 &&
    matrix[10] === 1 && matrix[15] === 1;
  const isIdentityMatrix = matrix => matrix.every((value, index) => value === IDENTITY[index]);
  const multiplyMatrices = (left, right) => {
    const output = new Array(16).fill(0);
    for (let column = 0; column < 4; column++) for (let row = 0; row < 4; row++) {
      for (let k = 0; k < 4; k++) output[column * 4 + row] += left[k * 4 + row] * right[column * 4 + k];
    }
    return output;
  };
  const translation = (x, y, z) => {
    const matrix = IDENTITY.slice();
    matrix[12] = x; matrix[13] = y; matrix[14] = z;
    return matrix;
  };
  const scaling = (x, y, z) => {
    const matrix = IDENTITY.slice();
    matrix[0] = x; matrix[5] = y; matrix[10] = z;
    return matrix;
  };
  const rotationX = degrees => {
    const radians = degrees * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
    const matrix = IDENTITY.slice();
    matrix[5] = c; matrix[6] = s; matrix[9] = -s; matrix[10] = c;
    return matrix;
  };
  const rotationY = degrees => {
    const radians = degrees * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
    const matrix = IDENTITY.slice();
    matrix[0] = c; matrix[2] = -s; matrix[8] = s; matrix[10] = c;
    return matrix;
  };
  const rotationZ = degrees => {
    const radians = degrees * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
    const matrix = IDENTITY.slice();
    matrix[0] = c; matrix[1] = s; matrix[4] = -s; matrix[5] = c;
    return matrix;
  };
  const rotationAxis = (x, y, z, degrees) => {
    const length = Math.hypot(x, y, z);
    if (!length) return IDENTITY.slice();
    x /= length; y /= length; z /= length;
    const radians = degrees * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians), t = 1 - c;
    const matrix = IDENTITY.slice();
    matrix[0] = x * x * t + c; matrix[1] = y * x * t + z * s; matrix[2] = z * x * t - y * s;
    matrix[4] = x * y * t - z * s; matrix[5] = y * y * t + c; matrix[6] = z * y * t + x * s;
    matrix[8] = x * z * t + y * s; matrix[9] = y * z * t - x * s; matrix[10] = z * z * t + c;
    return matrix;
  };
  const inverseMatrix = matrix => {
    const rows = Array.from({ length: 4 }, (_, row) => [
      matrix[row], matrix[4 + row], matrix[8 + row], matrix[12 + row],
      row === 0 ? 1 : 0, row === 1 ? 1 : 0, row === 2 ? 1 : 0, row === 3 ? 1 : 0,
    ]);
    for (let column = 0; column < 4; column++) {
      let pivot = column;
      for (let row = column + 1; row < 4; row++) {
        if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
      }
      if (Math.abs(rows[pivot][column]) < 1e-15) return new Array(16).fill(NaN);
      [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
      const divisor = rows[column][column];
      for (let index = 0; index < 8; index++) rows[column][index] /= divisor;
      for (let row = 0; row < 4; row++) if (row !== column) {
        const factor = rows[row][column];
        for (let index = 0; index < 8; index++) rows[row][index] -= factor * rows[column][index];
      }
    }
    return Array.from({ length: 16 }, (_, index) => rows[index % 4][4 + Math.floor(index / 4)]);
  };
  const matrixFrom = initializer => {
    if (initializer === undefined) return IDENTITY.slice();
    if (initializer === null) initializer = 'null';
    if (typeof initializer === 'string') {
      if (initializer.trim().toLowerCase() === 'none' || initializer.trim() === '') return IDENTITY.slice();
      if (/[+-]?(?:\d+\.?\d*|\.\d+)\s*(?:%|em|rem|ex|rex|ch|rch|cap|rcap|ic|ric|lh|rlh|vw|vh|vi|vb|vmin|vmax|svw|svh|svi|svb|svmin|svmax|lvw|lvh|lvi|lvb|lvmin|lvmax|dvw|dvh|dvi|dvb|dvmin|dvmax|cqw|cqh|cqi|cqb|cqmin|cqmax)(?![a-z-])/i.test(initializer)) {
        throw new SyntaxError('Context-dependent lengths cannot be resolved in a DOMMatrix string');
      }
      const parsed = globalThis.__auroraParseDOMMatrixString(initializer);
      const matrix = parsed === 'null' ? null : JSON.parse(parsed);
      if (!matrix || matrix.length !== 16) throw new SyntaxError('The transform string could not be parsed');
      return matrix.map(number);
    }
    if (Array.isArray(initializer) || ArrayBuffer.isView(initializer)) {
      const values = Array.from(initializer, number);
      if (values.length === 6) return [values[0], values[1], 0, 0, values[2], values[3], 0, 0, 0, 0, 1, 0, values[4], values[5], 0, 1];
      if (values.length === 16) return values;
      throw new TypeError('A matrix sequence must contain 6 or 16 numbers');
    }
    if (typeof DOMMatrixReadOnly !== 'undefined' && initializer instanceof DOMMatrixReadOnly) return initializer._m.slice();
    throw new TypeError('Unsupported matrix initializer');
  };
  const matrixFromInit = initializer => {
    if (initializer === null || initializer === undefined) return IDENTITY.slice();
    if (initializer instanceof DOMMatrixReadOnly) return initializer._m.slice();
    if (!initializer || typeof initializer !== 'object') throw new TypeError('A matrix initializer must be an object');
    const matrix = IDENTITY.slice();
    for (const name of MATRIX_NAMES) if (initializer[name] !== undefined) matrix[indexOf(name)] = number(initializer[name]);
    for (const alias in ALIASES) if (initializer[alias] !== undefined) {
      const name = ALIASES[alias];
      if (initializer[name] !== undefined && number(initializer[name]) !== number(initializer[alias])) {
        throw new TypeError('Conflicting matrix component and alias');
      }
      matrix[indexOf(name)] = number(initializer[alias]);
    }
    if (initializer.is2D !== undefined && Boolean(initializer.is2D) && !is2DMatrix(matrix)) {
      throw new TypeError('A 2D matrix cannot contain 3D components');
    }
    return matrix;
  };
  const initialIs2D = (initializer, matrix) => {
    if (initializer instanceof DOMMatrixReadOnly) return initializer._is2D;
    if (typeof initializer === 'string') {
      if (initializer.trim() === '' || initializer.trim().toLowerCase() === 'none') return true;
      if (/(?:^|[^a-z])(matrix3d|translate3d|translatez|scale3d|scalez|rotate3d|rotatex|rotatey|rotatez|perspective)\s*\(/i.test(initializer)) return false;
      return is2DMatrix(matrix);
    }
    if (Array.isArray(initializer) || ArrayBuffer.isView(initializer)) return initializer.length === 6;
    return true;
  };
  const initIs2D = (initializer, matrix) => {
    if (initializer instanceof DOMMatrixReadOnly) return initializer._is2D;
    if (initializer?.is2D !== undefined) return Boolean(initializer.is2D);
    return is2DMatrix(matrix);
  };
  const pointFromInit = initializer => {
    if (initializer === null || initializer === undefined) initializer = {};
    if (typeof initializer !== 'object') throw new TypeError('A point initializer must be an object');
    return new DOMPoint(initializer.x ?? 0, initializer.y ?? 0, initializer.z ?? 0, initializer.w ?? 1);
  };
  const cloneMatrix = matrix => {
    const clone = new DOMMatrix(matrix._m);
    clone._is2D = matrix._is2D;
    return clone;
  };
  const replaceMatrix = (target, matrix, otherIs2D = true) => {
    target._m = matrix;
    target._is2D = target._is2D && otherIs2D && is2DMatrix(matrix);
    return target;
  };
  const canonicalNumber = value => Object.is(value, -0) ? '0' : String(value);
  const matrixString = (matrix, is2D) => {
    const values = is2D
      ? [matrix[0], matrix[1], matrix[4], matrix[5], matrix[12], matrix[13]]
      : matrix;
    return (is2D ? 'matrix(' : 'matrix3d(') + values.map(canonicalNumber).join(', ') + ')';
  };

  class DOMPointReadOnly {
    constructor(x, y, z, w) {
      this._x = number(x ?? 0);
      this._y = number(y ?? 0);
      this._z = number(z ?? 0);
      this._w = number(w ?? 1);
    }
    get x() { return this._x; } get y() { return this._y; }
    get z() { return this._z; } get w() { return this._w; }
    matrixTransform(matrix) {
      if (!(matrix instanceof DOMMatrixReadOnly)) {
        const values = matrixFromInit(matrix), converted = new DOMMatrix(values);
        converted._is2D = initIs2D(matrix, values);
        matrix = converted;
      }
      return matrix.transformPoint(this);
    }
    toJSON() { return { x: this.x, y: this.y, z: this.z, w: this.w }; }
    static fromPoint(point) {
      const result = pointFromInit(point);
      return new DOMPointReadOnly(result.x, result.y, result.z, result.w);
    }
  }
  class DOMPoint extends DOMPointReadOnly {
    set x(value) { this._x = number(value); } get x() { return this._x; }
    set y(value) { this._y = number(value); } get y() { return this._y; }
    set z(value) { this._z = number(value); } get z() { return this._z; }
    set w(value) { this._w = number(value); } get w() { return this._w; }
    static fromPoint(point) {
      return pointFromInit(point);
    }
  }

  class DOMMatrixReadOnly {
    constructor(initializer) { this._m = matrixFrom(initializer); this._is2D = initialIs2D(initializer, this._m); }
    get is2D() { return this._is2D; }
    get isIdentity() { return isIdentityMatrix(this._m); }
    multiply(other) { return cloneMatrix(this).multiplySelf(other); }
    translate(tx, ty, tz) { return cloneMatrix(this).translateSelf(tx, ty, tz); }
    scale(scaleX, scaleY, scaleZ, originX, originY, originZ) { return cloneMatrix(this).scaleSelf(scaleX, scaleY, scaleZ, originX, originY, originZ); }
    scale3d(scale, originX, originY, originZ) { return cloneMatrix(this).scaleSelf(scale, scale, scale, originX, originY, originZ); }
    rotate(rotX, rotY, rotZ) { return cloneMatrix(this).rotateSelf(rotX, rotY, rotZ); }
    rotateFromVector(x, y) { return cloneMatrix(this).rotateFromVectorSelf(x, y); }
    rotateAxisAngle(x, y, z, angle) { return cloneMatrix(this).rotateAxisAngleSelf(x, y, z, angle); }
    skewX(angle) { return cloneMatrix(this).skewXSelf(angle); }
    skewY(angle) { return cloneMatrix(this).skewYSelf(angle); }
    flipX() { return cloneMatrix(this).scaleSelf(-1, 1, 1); }
    flipY() { return cloneMatrix(this).scaleSelf(1, -1, 1); }
    inverse() { return cloneMatrix(this).invertSelf(); }
    transformPoint(point) {
      point = point instanceof DOMPointReadOnly ? point : pointFromInit(point);
      const m = this._m, x = point.x, y = point.y, z = point.z, w = point.w;
      return new DOMPoint(
        x * m[0] + y * m[4] + z * m[8] + w * m[12],
        x * m[1] + y * m[5] + z * m[9] + w * m[13],
        x * m[2] + y * m[6] + z * m[10] + w * m[14],
        x * m[3] + y * m[7] + z * m[11] + w * m[15],
      );
    }
    toFloat32Array() { return new Float32Array(this._m); }
    toFloat64Array() { return new Float64Array(this._m); }
    toJSON() {
      const result = {
        a: this.a, b: this.b, c: this.c, d: this.d, e: this.e, f: this.f,
      };
      for (const name of MATRIX_NAMES) result[name] = this[name];
      result.is2D = this.is2D;
      result.isIdentity = this.isIdentity;
      return result;
    }
    toString() { return matrixString(this._m, this._is2D); }
    static fromMatrix(other) {
      const matrix = matrixFromInit(other), result = new DOMMatrixReadOnly(matrix);
      result._is2D = initIs2D(other, matrix);
      return result;
    }
    static fromFloat32Array(values) { return new DOMMatrixReadOnly(values); }
    static fromFloat64Array(values) { return new DOMMatrixReadOnly(values); }
  }

  class DOMMatrix extends DOMMatrixReadOnly {
    constructor(initializer) { super(initializer); }
    multiplySelf(other) {
      const otherMatrix = other instanceof DOMMatrixReadOnly ? other._m : matrixFromInit(other);
      const otherIs2D = other instanceof DOMMatrixReadOnly ? other._is2D : initIs2D(other, otherMatrix);
      other = otherMatrix;
      return replaceMatrix(this, multiplyMatrices(this._m, other), otherIs2D);
    }
    preMultiplySelf(other) {
      const otherMatrix = other instanceof DOMMatrixReadOnly ? other._m : matrixFromInit(other);
      const otherIs2D = other instanceof DOMMatrixReadOnly ? other._is2D : initIs2D(other, otherMatrix);
      other = otherMatrix;
      return replaceMatrix(this, multiplyMatrices(other, this._m), otherIs2D);
    }
    translateSelf(tx, ty, tz) {
      return replaceMatrix(this, multiplyMatrices(this._m, translation(number(tx ?? 0), number(ty ?? 0), number(tz ?? 0))));
    }
    scaleSelf(scaleX, scaleY, scaleZ, originX, originY, originZ) {
      scaleX = number(scaleX ?? 1); scaleY = number(scaleY ?? scaleX); scaleZ = number(scaleZ ?? 1);
      originX = number(originX ?? 0); originY = number(originY ?? 0); originZ = number(originZ ?? 0);
      const around = multiplyMatrices(translation(originX, originY, originZ),
        multiplyMatrices(scaling(scaleX, scaleY, scaleZ), translation(-originX, -originY, -originZ)));
      return replaceMatrix(this, multiplyMatrices(this._m, around));
    }
    rotateSelf(rotX, rotY, rotZ) {
      if (rotY === undefined && rotZ === undefined) { rotZ = rotX ?? 0; rotX = 0; rotY = 0; }
      rotX = number(rotX ?? 0); rotY = number(rotY ?? 0); rotZ = number(rotZ ?? 0);
      return replaceMatrix(this, multiplyMatrices(this._m, multiplyMatrices(rotationZ(rotZ), multiplyMatrices(rotationY(rotY), rotationX(rotX)))));
    }
    rotateFromVectorSelf(x, y) {
      x = number(x ?? 0); y = number(y ?? 0);
      if (x || y) replaceMatrix(this, multiplyMatrices(this._m, rotationZ(Math.atan2(y, x) * 180 / Math.PI)));
      return this;
    }
    rotateAxisAngleSelf(x, y, z, angle) {
      return replaceMatrix(this, multiplyMatrices(this._m, rotationAxis(number(x ?? 0), number(y ?? 0), number(z ?? 1), number(angle ?? 0))));
    }
    skewXSelf(angle) {
      const matrix = IDENTITY.slice(); matrix[4] = Math.tan(number(angle) * Math.PI / 180);
      return replaceMatrix(this, multiplyMatrices(this._m, matrix));
    }
    skewYSelf(angle) {
      const matrix = IDENTITY.slice(); matrix[1] = Math.tan(number(angle) * Math.PI / 180);
      return replaceMatrix(this, multiplyMatrices(this._m, matrix));
    }
    invertSelf() { return replaceMatrix(this, inverseMatrix(this._m)); }
    setMatrixValue(value) {
      const matrix = matrixFrom(String(value));
      this._m = matrix; this._is2D = initialIs2D(String(value), matrix); return this;
    }
    static fromMatrix(other) {
      const matrix = matrixFromInit(other), result = new DOMMatrix(matrix);
      result._is2D = initIs2D(other, matrix);
      return result;
    }
    static fromFloat32Array(values) { return new DOMMatrix(values); }
    static fromFloat64Array(values) { return new DOMMatrix(values); }
  }

  for (const name of MATRIX_NAMES) {
    const index = indexOf(name);
    Object.defineProperty(DOMMatrixReadOnly.prototype, name, { get() { return this._m[index]; }, enumerable: true, configurable: true });
    Object.defineProperty(DOMMatrix.prototype, name, {
      get() { return this._m[index]; }, set(value) {
        this._m[index] = number(value);
        if (this._is2D && !is2DMatrix(this._m)) this._is2D = false;
      }, enumerable: true, configurable: true,
    });
  }
  for (const alias in ALIASES) {
    const name = ALIASES[alias], index = indexOf(name);
    Object.defineProperty(DOMMatrixReadOnly.prototype, alias, { get() { return this._m[index]; }, enumerable: true, configurable: true });
    Object.defineProperty(DOMMatrix.prototype, alias, {
      get() { return this._m[index]; }, set(value) {
        this._m[index] = number(value);
        if (this._is2D && !is2DMatrix(this._m)) this._is2D = false;
      }, enumerable: true, configurable: true,
    });
  }

  globalThis.DOMPointReadOnly = DOMPointReadOnly;
  globalThis.DOMPoint = DOMPoint;
  globalThis.DOMMatrixReadOnly = DOMMatrixReadOnly;
  globalThis.DOMMatrix = DOMMatrix;
  globalThis.WebKitCSSMatrix = DOMMatrix;
})();
`;
