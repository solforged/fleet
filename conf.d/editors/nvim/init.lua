-- Minimal portable Neovim configuration (zero plugin-manager boot overhead).
-- Optional plugins (mini.nvim, gitsigns, which-key, treesitter-context) are
-- enabled when installed in packpath/runtimepath and skipped cleanly otherwise.

vim.g.mapleader = " "
vim.g.maplocalleader = " "
vim.g.my_colorscheme = vim.g.my_colorscheme or "orrery"

local opt = vim.opt
opt.number = true
opt.relativenumber = true
opt.cursorline = true
opt.signcolumn = "yes"
opt.termguicolors = true
opt.clipboard = "unnamedplus"
opt.undofile = true
opt.ignorecase = true
opt.smartcase = true
opt.expandtab = true
opt.shiftwidth = 2
opt.tabstop = 2
opt.smartindent = true
opt.wrap = false
opt.scrolloff = 6
opt.splitright = true
opt.splitbelow = true
opt.updatetime = 250
opt.confirm = true

local function apply_colorscheme()
  local name = vim.g.my_colorscheme or "orrery"
  if not pcall(vim.cmd.colorscheme, name) then
    vim.cmd.colorscheme("habamax")
  end
end

apply_colorscheme()

local group = vim.api.nvim_create_augroup("fleet_neovim", { clear = true })

-- Re-apply the theme when the terminal flips dark/light appearance.
vim.api.nvim_create_autocmd("OptionSet", {
  group = group,
  pattern = "background",
  callback = apply_colorscheme,
})

-- Enable built-in Treesitter highlighting whenever a parser is available.
vim.api.nvim_create_autocmd("FileType", {
  group = group,
  callback = function(ev)
    pcall(vim.treesitter.start, ev.buf)
  end,
})

-- Indent guides only make sense in file buffers, not help, terminals, or pickers.
vim.api.nvim_create_autocmd({ "FileType", "TermOpen" }, {
  group = group,
  callback = function(ev)
    if vim.bo[ev.buf].buftype ~= "" then
      vim.b[ev.buf].miniindentscope_disable = true
    end
  end,
})

local function setup_optional(mod, opts)
  local ok, plugin = pcall(require, mod)
  if ok and type(plugin.setup) == "function" then
    plugin.setup(opts)
  end
  return ok and plugin or nil
end

setup_optional("mini.pairs")
setup_optional("mini.pick")
setup_optional("mini.statusline")
setup_optional("mini.surround")
local mini_extra = setup_optional("mini.extra")
if mini_extra then
  setup_optional("mini.ai", {
    mappings = { around_next = "aN", inside_next = "iN", around_last = "aL", inside_last = "iL" },
    custom_textobjects = { B = mini_extra.gen_ai_spec.buffer() },
    n_lines = 500,
  })
end
setup_optional("mini.bracketed", {
  comment = { suffix = "k" },
  undo = { suffix = "" },
})
local ok_indent, indentscope = pcall(require, "mini.indentscope")
if ok_indent then
  indentscope.setup({
    symbol = "│",
    draw = { animation = indentscope.gen_animation.none() },
  })
end
setup_optional("treesitter-context", { max_lines = 5 })
setup_optional("gitsigns")
setup_optional("which-key")

local map = vim.keymap.set
map("n", "<Esc>", "<cmd>nohlsearch<cr>", { desc = "Clear search highlight" })
map("n", "<leader>ff", "<cmd>Pick files<cr>", { desc = "Find files" })
map("n", "<leader>fg", "<cmd>Pick grep_live<cr>", { desc = "Live grep" })
map("n", "<leader>fb", "<cmd>Pick buffers<cr>", { desc = "Find buffers" })
map("n", "<leader>fd", "<cmd>Pick diagnostic<cr>", { desc = "Find diagnostics" })
map("n", "<leader>fs", "<cmd>Pick lsp scope='document_symbol'<cr>", { desc = "Find document symbols" })
map("n", "<leader>cf", vim.lsp.buf.format, { desc = "Format buffer" })
map("n", "<leader>w", "<cmd>write<cr>", { desc = "Save buffer" })
map("n", "<leader>q", "<cmd>quit<cr>", { desc = "Quit window" })
