// 検証用の小さな注文アプリ。BUG 環境変数で「バグ入り(mutant)」を切り替える。
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 4100);
const BUG = process.env.BUG ?? 'none';

const page = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>Bean Shop</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 640px; margin: 24px auto; }
  section { border: 1px solid #ccc; border-radius: 8px; padding: 12px 16px; margin: 12px 0; }
  li { margin: 6px 0; }
  .error { color: #b00020; }
</style>
</head>
<body>
<h1>Bean Shop</h1>

<section aria-labelledby="products-h">
  <h2 id="products-h">Products</h2>
  <ul id="products"></ul>
</section>

<section aria-labelledby="cart-h">
  <h2 id="cart-h">Cart</h2>
  <ul id="cart-lines"><li>Your cart is empty.</li></ul>
  <label>Coupon
    <select id="coupon" aria-label="Coupon">
      <option value="">None</option>
      <option value="WELCOME10">WELCOME10 (10% off)</option>
      <option value="FREESHIP">FREESHIP (free shipping)</option>
    </select>
  </label>
  <dl id="summary">
    <dt>Subtotal</dt><dd id="subtotal" data-testid="subtotal">¥0</dd>
    <dt>Discount</dt><dd id="discount" data-testid="discount">-¥0</dd>
    <dt>Shipping</dt><dd id="shipping" data-testid="shipping">¥0</dd>
    <dt>Total</dt><dd id="total" data-testid="total">¥0</dd>
  </dl>
  <label><input type="checkbox" id="terms"> I agree to the terms</label>
  <button id="place" disabled>Place order</button>
</section>

<div id="errors" role="alert"></div>
<section id="result" aria-label="Order result" hidden>
  <h2>Order result</h2>
  <p id="result-text" role="status"></p>
  <ul id="result-items"></ul>
</section>

<script>
const BUG = ${JSON.stringify(BUG)};
const PRODUCTS = [
  { id: 'ethiopia', name: 'Ethiopia', price: 1200 },
  { id: 'colombia', name: 'Colombia', price: 1000 },
  { id: 'kenya', name: 'Kenya', price: 1500 },
];
const FREE_SHIPPING_FROM = 3000;
const SHIPPING_FEE = 500;
const yen = (n) => '¥' + n.toLocaleString('en-US');
const cart = new Map();
const $ = (id) => document.getElementById(id);

for (const p of PRODUCTS) {
  const li = document.createElement('li');
  li.innerHTML = '<span></span> ' + '<button></button>';
  li.querySelector('span').textContent = p.name + ' ' + yen(p.price);
  const b = li.querySelector('button');
  b.textContent = 'Add ' + p.name + ' to cart';
  b.addEventListener('click', () => { cart.set(p.id, (cart.get(p.id) ?? 0) + 1); render(); });
  $('products').append(li);
}

function calc() {
  let subtotal = 0;
  for (const [id, qty] of cart) subtotal += PRODUCTS.find((p) => p.id === id).price * qty;
  const coupon = $('coupon').value;
  let discount = coupon === 'WELCOME10' ? Math.floor(subtotal * 0.1) : 0;
  if (BUG === 'coupon_ignored') discount = 0;
  let shipping = subtotal === 0 || subtotal >= FREE_SHIPPING_FROM || coupon === 'FREESHIP' ? 0 : SHIPPING_FEE;
  let total = subtotal - discount + shipping;
  let shippingLabel = yen(shipping);
  if (BUG === 'total_double_discount') total = subtotal - discount * 2 + shipping;
  if (BUG === 'shipping_hidden' && shipping > 0) shippingLabel = yen(0);
  return { subtotal, discount, shipping, total, shippingLabel, coupon };
}

function render() {
  const c = calc();
  const lines = [...cart].map(([id, qty]) => {
    const p = PRODUCTS.find((x) => x.id === id);
    const shownQty = BUG === 'qty_label' ? 1 : qty;
    return '<li>' + p.name + ' × ' + shownQty + ' = ' + yen(p.price * qty) + '</li>';
  });
  $('cart-lines').innerHTML = lines.join('') || '<li>Your cart is empty.</li>';
  $('subtotal').textContent = yen(c.subtotal);
  $('discount').textContent = '-' + yen(c.discount);
  $('shipping').textContent = c.shippingLabel;
  $('total').textContent = yen(c.total);
  $('place').disabled = !($('terms').checked && cart.size > 0);
}

$('coupon').addEventListener('change', render);
$('terms').addEventListener('change', render);

$('place').addEventListener('click', () => {
  const c = calc();
  if (BUG === 'silent_failure') return;
  $('result').hidden = false;
  const items = [...cart].map(([id, qty]) => ({ name: PRODUCTS.find((p) => p.id === id).name, qty }));
  if (BUG === 'wrong_item' && items.length > 0) items[0].name = 'Kenya';
  $('result-text').textContent = BUG === 'cancelled_copy'
    ? 'Order cancelled. Total: ' + yen(c.total)
    : 'Order confirmed #1001. Total: ' + yen(c.total);
  $('result-items').innerHTML = items.map((i) => '<li>' + i.name + ' × ' + i.qty + '</li>').join('');
  if (BUG === 'contradiction') $('errors').textContent = 'Payment failed. Please try again.';
});

render();
</script>
</body>
</html>`;

createServer((req, res) => {
  if (req.url === '/' || req.url?.startsWith('/?')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page);
    return;
  }
  res.writeHead(404).end('not found');
}).listen(port, () => console.log(`bean-shop (${BUG}) on :${port}`));
