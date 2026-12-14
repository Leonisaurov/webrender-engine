-- Nebula Labs interactive shell, written and executed as Lua 5.4 in Aurora.
-- This page intentionally reuses Nebula's HTML/CSS and the shared Aurora DOM.

local doc = document
local root = doc.documentElement
local body = doc.body
if body then body.classList:add("static") end

local function one(selector, scope)
  if scope then return scope:querySelector(selector) end
  return doc:querySelector(selector)
end

local function all(selector, scope)
  if scope then return scope:querySelectorAll(selector) end
  return doc:querySelectorAll(selector)
end

-- Dropdown and mobile navigation.
local dropdown = one("#productsDropdown")
local dropdownTrigger = one("#dropdownTrigger")
if dropdown and dropdownTrigger then
  dropdownTrigger:addEventListener("click", function(event)
    event:stopPropagation()
    dropdown.classList:toggle("open")
  end)
  doc:addEventListener("click", function(event)
    if not dropdown:contains(event.target) then dropdown.classList:remove("open") end
  end)
end

local burger = one("#navBurger")
local nav = one("#mainNav")
if burger and nav then
  burger:addEventListener("click", function()
    nav.classList:toggle("mobile-open")
  end)
  for _, link in ipairs(all(".nav-link", nav)) do
    link:addEventListener("click", function() nav.classList:remove("mobile-open") end)
  end
end

-- A small state table demonstrates ordinary Lua table values and closures.
local savedTheme = localStorage:getItem("nebula.theme")
local savedBilling = localStorage:getItem("nebula.billing")
local ui = {
  dark = savedTheme == "dark",
  selectedTab = "tab-warehouse",
  billing = savedBilling == "yearly" and "yearly" or "monthly",
}
local themeLabel = one("#themeLabel")
local themeToggle = one("#themeToggle")
local function applyTheme(persist)
  root.classList:toggle("theme-dark", ui.dark)
  if themeLabel then themeLabel.textContent = ui.dark and "Oscuro" or "Claro" end
  if persist then localStorage:setItem("nebula.theme", ui.dark and "dark" or "light") end
end
applyTheme(false)
if themeToggle then
  themeToggle:addEventListener("click", function()
    ui.dark = not ui.dark
    applyTheme(true)
  end)
end

-- Modal visibility is represented by the real hidden attribute and CSS class.
local overlay = one("#modalOverlay")
local function closeModal()
  if not overlay then return end
  overlay.classList:remove("visible")
  setTimeout(function() overlay:setAttribute("hidden", "") end, 260)
end
local openModal = one("#openModal")
if openModal and overlay then
  openModal:addEventListener("click", function()
    overlay:removeAttribute("hidden")
    requestAnimationFrame(function()
      requestAnimationFrame(function() overlay.classList:add("visible") end)
    end)
  end)
  local close = one("#modalClose")
  local cancel = one("#modalCancel")
  local confirm = one("#modalConfirm")
  if close then close:addEventListener("click", closeModal) end
  if cancel then cancel:addEventListener("click", closeModal) end
  if confirm then confirm:addEventListener("click", closeModal) end
  overlay:addEventListener("click", function(event)
    if event.target == overlay then closeModal() end
  end)
  doc:addEventListener("keydown", function(event)
    if event.key == "Escape" then closeModal() end
  end)
end

-- Tabs and billing update only the shared DOM; the state stays native Lua.
local tabs = one("#tabsComponent")
if tabs then
  local buttons = all(".tab-btn", tabs)
  local panels = all(".tab-panel", tabs)
  for _, button in ipairs(buttons) do
    button:addEventListener("click", function()
      ui.selectedTab = button:getAttribute("data-tab") or ""
      for _, candidate in ipairs(buttons) do
        candidate.classList:toggle("is-active", candidate == button)
      end
      for _, panel in ipairs(panels) do
        panel.classList:toggle("is-active", panel.id == ui.selectedTab)
      end
    end)
  end
end

local billingButtons = all(".billing-btn")
local function applyBilling(persist)
  for _, candidate in ipairs(billingButtons) do
    candidate.classList:toggle("is-active", candidate:getAttribute("data-cycle") == ui.billing)
  end
  for _, amount in ipairs(all(".price-amount")) do
    local value = amount:getAttribute("data-" .. ui.billing)
    if value then amount.textContent = value end
  end
  if persist then localStorage:setItem("nebula.billing", ui.billing) end
end
applyBilling(false)
for _, button in ipairs(billingButtons) do
  button:addEventListener("click", function()
    ui.billing = button:getAttribute("data-cycle") or "monthly"
    applyBilling(true)
  end)
end

-- FAQ accordions close their siblings using a Lua array of actual DOM nodes.
local faqItems = all(".faq-item")
for _, item in ipairs(faqItems) do
  local question = one(".faq-question", item)
  if question then
    question:addEventListener("click", function()
      local wasOpen = item.classList:contains("open")
      for _, sibling in ipairs(faqItems) do
        if sibling ~= item then sibling.classList:remove("open") end
      end
      item.classList:toggle("open", not wasOpen)
    end)
  end
end

local recalc = one("#recalcStat")
local miniStat = one("#miniStat")
if recalc and miniStat then
  recalc:addEventListener("click", function()
    miniStat.textContent = tostring(math.random(30, 70)) .. " h"
  end)
end

local function validEmail(value)
  return value:match("^[%w%._%+%-]+@[%w%-%.]+%.[%a][%a]+$") ~= nil
end

local function setFieldError(inputId, message)
  local input = one("#" .. inputId)
  local errorText = one('[data-error-for="' .. inputId .. '"]')
  if errorText then errorText.textContent = message or "" end
  if input and input.parentElement then
    input.parentElement.classList:toggle("has-error", message ~= nil and message ~= "")
  end
end

local contact = one("#contactForm")
if contact then
  contact:addEventListener("submit", function(event)
    event:preventDefault()
    local name = one("#fName")
    local email = one("#fEmail")
    local message = one("#fMessage")
    local terms = one("#fTerms")
    local okay = true
    local nameValue = name and name.value or ""
    local emailValue = email and email.value or ""
    local messageValue = message and message.value or ""
    if #nameValue:match("^%s*(.-)%s*$") < 2 then
      setFieldError("fName", "Escribe tu nombre (mínimo 2 caracteres).")
      okay = false
    else setFieldError("fName", "") end
    if not validEmail(emailValue) then
      setFieldError("fEmail", "Introduce un email válido.")
      okay = false
    else setFieldError("fEmail", "") end
    if #messageValue:match("^%s*(.-)%s*$") < 10 then
      setFieldError("fMessage", "Cuéntanos un poco más (mínimo 10 caracteres).")
      okay = false
    else setFieldError("fMessage", "") end
    if not terms or not terms.checked then
      setFieldError("fTerms", "Necesitamos tu consentimiento.")
      okay = false
    else setFieldError("fTerms", "") end
    local success = one("#formSuccess")
    local submit = one("#submitBtn")
    if okay then
      if success then success:removeAttribute("hidden") end
      if submit then submit.textContent = "¡Enviada!" end
    elseif success then
      success:setAttribute("hidden", "")
    end
  end)
end

local newsletter = one("#newsForm")
if newsletter then
  newsletter:addEventListener("submit", function(event)
    event:preventDefault()
    local email = one("#newsEmail")
    local note = one("#newsMsg")
    if not note or not email then return end
    if validEmail(email.value) then
      note.textContent = "¡Listo! Revisa tu bandeja de entrada."
      note.classList:remove("is-error")
      email.value = ""
    else
      note.textContent = "Ese email no parece válido."
      note.classList:add("is-error")
    end
  end)
end

console:info("Nebula Lua: DOM, eventos, tablas y timers activos")
