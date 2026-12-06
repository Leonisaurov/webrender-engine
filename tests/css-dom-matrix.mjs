import pw from './cdp.mjs';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const viewport = { width: 640, height: 480 };
const probe = String.raw`(() => {
  const array = value => Array.from(value);
  const point = value => [value.x, value.y, value.z, value.w];
  const operation = callback => { const matrix = new DOMMatrix(); callback(matrix); return array(matrix.toFloat64Array()); };
  const matrix2d = new DOMMatrix([1, 2, 3, 4, 5, 6]);
  const matrix3d = new DOMMatrix('perspective(300px) rotateY(35deg) translate3d(10px,20px,30px)');
  const cssString = new DOMMatrix('translate(10px,20px) rotate(30deg) scale(2)');
  const calcString = new DOMMatrix('translateX(calc(10px + 2px)) rotate(1turn)');
  const pointInput = new DOMPoint(2, 3, 4, 1);
  const thrown = callback => { try { callback(); return ''; } catch (error) { return error.name; } };
  const transformedPoint = matrix3d.transformPoint(pointInput);
  const pointMatrixTransform = pointInput.matrixTransform(matrix3d);
  const dictionaryPoint = new DOMMatrix().transformPoint({ x: 5, y: 6 });
  const nullPoint = new DOMMatrix().transformPoint(null);
  const dictionaryMatrixPoint = pointInput.matrixTransform({ m41: 10, m42: 20 });
  const invertible = new DOMMatrix([2, 0, 0, 3, 8, 12]).translateSelf(4, 5, 6);
  const inverse = invertible.inverse();
  const identityAfterInverse = invertible.multiply(inverse);
  const mutable = new DOMMatrix(); mutable.a = 2; mutable.b = 3; mutable.c = 4; mutable.d = 5; mutable.e = 6; mutable.f = 7;
  const readonly = new DOMMatrixReadOnly([1, 0, 0, 1, 10, 20]).translate(3, 4);
  const readonlyNonUniformScale = new DOMMatrixReadOnly([1, 0, 0, 1, 10, 20]).scaleNonUniform(2, 3);
  const fromInit = DOMMatrix.fromMatrix({ m11: 2, m22: 3, m33: 4, m44: 1 });
  const fromFloat = DOMMatrix.fromFloat64Array(matrix3d.toFloat64Array());
  const setMatrix = new DOMMatrix(); const setMatrixReturn = setMatrix.setMatrixValue('translateX(10px)');
  const beforeInvalidSet = setMatrix.toString(); const invalidSet = thrown(() => setMatrix.setMatrixValue('not-a-transform'));
  const nonInvertible = new DOMMatrix([0, 0, 0, 0, 0, 0]).invertSelf();
  const flags = new DOMMatrix(); const initialFlag = flags.is2D; flags.m13 = 0; const defaultComponent = flags.is2D;
  flags.m13 = 1; const after3DComponent = flags.is2D; flags.m13 = 0;
  const init2DFlag = DOMMatrix.fromMatrix({ m11: 1, is2D: false });
  const prototypeSurface = [DOMPointReadOnly, DOMPoint, DOMMatrixReadOnly, DOMMatrix]
    .map(constructor => Object.getOwnPropertyNames(constructor.prototype).sort());
  const instanceSurface = [new DOMPointReadOnly(), new DOMPoint(), new DOMMatrixReadOnly(), new DOMMatrix()]
    .map(instance => [Object.keys(instance).length, Object.getOwnPropertyNames(instance).length]);
  return {
    prototypeSurface,
    instanceSurface,
    constructors: {
      matrix2d: array(matrix2d.toFloat64Array()), aliases: [matrix2d.a, matrix2d.b, matrix2d.c, matrix2d.d, matrix2d.e, matrix2d.f],
      string2d: matrix2d.toString(), is2D: matrix2d.is2D, isIdentity: matrix2d.isIdentity,
      json: matrix2d.toJSON(),
      matrix3d: array(matrix3d.toFloat64Array()), string3d: matrix3d.toString(),
      cssString: array(cssString.toFloat64Array()),
      calcString: array(calcString.toFloat64Array()),
      fromInit: array(fromInit.toFloat64Array()), fromFloat: array(fromFloat.toFloat64Array()),
      matrix3dIs2D: matrix3d.is2D, explicit3DInitIs2D: init2DFlag.is2D,
      setMatrixValue: [setMatrixReturn === setMatrix, setMatrix.toString(), invalidSet, setMatrix.toString() === beforeInvalidSet],
    },
    operations: {
      multiply: operation(m => m.translateSelf(3, 4, 5).multiplySelf(new DOMMatrix().scaleSelf(2, 3, 4))),
      preMultiply: operation(m => m.translateSelf(3, 4, 5).preMultiplySelf(new DOMMatrix().scaleSelf(2, 3, 4))),
      scale3dSelf: operation(m => m.scale3dSelf(2, 5, 6, 7)),
      translate: operation(m => m.translateSelf(10, 20, 30)),
      scaleOrigin: operation(m => m.scaleSelf(2, 3, 4, 5, 6, 7)),
      rotate2d: operation(m => m.rotateSelf(30)),
      rotateEuler: operation(m => m.rotateSelf(20, 30, 40)),
      rotateVector: operation(m => m.rotateFromVectorSelf(3, 4)),
      rotateAxisAngle: operation(m => m.rotateAxisAngleSelf(1, 2, 3, 45)),
      skewX: operation(m => m.skewXSelf(25)),
      skewY: operation(m => m.skewYSelf(-15)),
      point: point(transformedPoint), pointMatrixTransform: point(pointMatrixTransform),
      dictionaryPoint: point(dictionaryPoint), nullPoint: point(nullPoint),
      dictionaryMatrixPoint: point(dictionaryMatrixPoint), nullMatrixPoint: pointInput.matrixTransform(null).toJSON(),
      inverse: array(inverse.toFloat64Array()), identityAfterInverse: array(identityAfterInverse.toFloat64Array()),
      readonlyTranslate: array(readonly.toFloat64Array()), readonlyInstance: readonly instanceof DOMMatrixReadOnly,
      readonlyNonUniformScale: array(readonlyNonUniformScale.toFloat64Array()),
      mutableAliases: array(mutable.toFloat64Array()),
      float32Length: matrix3d.toFloat32Array().length, float64Length: matrix3d.toFloat64Array().length,
      nonInvertibleIsNaN: array(nonInvertible.toFloat64Array()).every(Number.isNaN),
      is2DFlagMutation: [initialFlag, defaultComponent, after3DComponent, flags.is2D],
      apiMethods: [typeof DOMMatrix.prototype.scale3dSelf, typeof DOMMatrixReadOnly.prototype.scaleNonUniform],
    },
    points: {
      readOnly: point(new DOMPointReadOnly(1, 2, 3, 4)),
      readOnlyFromPoint: point(DOMPointReadOnly.fromPoint({ x: 9, y: 8, z: 7, w: 6 })),
      fromPoint: point(DOMPoint.fromPoint({ x: 5, y: 6, z: 7, w: 8 })),
      fromNull: point(DOMPoint.fromPoint(null)),
      fromMatrixNullIs2D: DOMMatrix.fromMatrix(null).is2D,
      invalidSequence: thrown(() => new DOMMatrix([1, 2, 3])),
      invalidString: thrown(() => new DOMMatrix('not-a-transform')),
      nullMatrix: thrown(() => new DOMMatrix(null)),
      conflictingInitAliases: thrown(() => DOMMatrix.fromMatrix({ m11: 2, a: 3 })),
      infinity: String(new DOMMatrix([Infinity, 0, 0, 1, 0, 0]).a),
      bigint: thrown(() => new DOMPoint(1n)),
      invalidPointInit: thrown(() => DOMPoint.fromPoint(42)),
      contextDependentLengths: ['translateX(10vw)', 'translateX(1em)', 'translateX(50%)', 'translateX(calc(1em + 2px))']
        .map(value => thrown(() => new DOMMatrix(value))),
      invalid3dSpacing: thrown(() => new DOMMatrix('translate3d(10px 20px 30px)')),
    },
  };
})()`;

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
try {
  const enginePage = await browser.newPage({ viewport });
  await enginePage.goto(`${base}/?vw=${viewport.width}&vh=${viewport.height}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await enginePage.waitForFunction(() => window.__ENGINE__?.ready === true, null, { timeout: 60000 });
  const engineRaw = await enginePage.evaluate(probe =>
    window.__ENGINE__.scriptRuntime.evalScript(`JSON.stringify(${probe})`), probe);

  const referencePage = await browser.newPage({ viewport });
  await referencePage.goto('about:blank');
  const native = await referencePage.evaluate(probe => eval(probe), probe);
  await referencePage.close();
  const engine = engineRaw ? JSON.parse(engineRaw) : null;
  let maxDelta = 0, errors = [];
  const compare = (left, right, path = '$') => {
    if (typeof left === 'number' && typeof right === 'number') {
      const delta = Math.abs(left - right);
      maxDelta = Math.max(maxDelta, delta);
      if (delta > 1e-7) errors.push({ path, left, right, delta });
      return;
    }
    if (Array.isArray(left) && Array.isArray(right)) {
      if (left.length !== right.length) errors.push({ path, leftLength: left.length, rightLength: right.length });
      for (let index = 0; index < Math.min(left.length, right.length); index++) compare(left[index], right[index], `${path}[${index}]`);
      return;
    }
    if (left && right && typeof left === 'object' && typeof right === 'object') {
      const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
      for (const key of keys) compare(left[key], right[key], `${path}.${key}`);
      return;
    }
    if (left !== right) errors.push({ path, left, right });
  };
  compare(engine, native);
  const pass = !!engine && errors.length === 0;
  console.log(`${pass ? 'PASS' : 'FAIL'} DOMMatrix/DOMPoint 2D and 3D operations match Chromium`);
  console.log(JSON.stringify({ maxDelta, errors: errors.slice(0, 20) }));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close();
}
