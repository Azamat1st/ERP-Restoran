import {
  ArrowDownRight,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Banknote,
  Bell,
  Boxes,
  Briefcase,
  Building2,
  Calculator,
  Calendar,
  CalendarCheck,
  CalendarDays,
  Camera,
  ChartColumn,
  Check,
  ChefHat,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleQuestionMark,
  ClipboardCheck,
  ClipboardList,
  Clock,
  CreditCard,
  Download,
  Factory,
  Ellipsis,
  FileText,
  Funnel,
  Handshake,
  HandCoins,
  History,
  House,
  Inbox,
  Info,
  Landmark,
  LayoutGrid,
  Lightbulb,
  ListChecks,
  Lock,
  LockKeyhole,
  LogOut,
  Menu,
  Minus,
  Package,
  PanelsTopLeft,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Scale,
  Scissors,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Store,
  Trash2,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  Truck,
  Undo2,
  Upload,
  User,
  Users,
  UtensilsCrossed,
  Wallet,
  Warehouse,
  WifiOff,
  X,
  type LucideIcon,
} from 'lucide-react';

/**
 * Единственный путь к иконкам (U.3.1): одна обёртка над lucide-react, один `strokeWidth` 1,9 — как на
 * картинках D·Nur. Реестр меню хранит имя иконки строкой (`IconName`), компонент подбирает эта карта.
 * Эмодзи и «←» текстом не используем. Нужна новая иконка — добавь её сюда, а не импортируй lucide напрямую.
 */
export const ICONS = {
  'arrow-down-right': ArrowDownRight,
  'arrow-left': ArrowLeft,
  'arrow-left-right': ArrowLeftRight,
  'arrow-right': ArrowRight,
  'arrow-up-right': ArrowUpRight,
  banknote: Banknote,
  bell: Bell,
  boxes: Boxes,
  briefcase: Briefcase,
  building: Building2,
  calculator: Calculator,
  calendar: Calendar,
  'calendar-check': CalendarCheck,
  'calendar-days': CalendarDays,
  camera: Camera,
  chart: ChartColumn,
  check: Check,
  'chef-hat': ChefHat,
  'chevron-down': ChevronDown,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  'circle-alert': CircleAlert,
  'circle-check': CircleCheck,
  clipboard: ClipboardList,
  'clipboard-check': ClipboardCheck,
  clock: Clock,
  coins: HandCoins,
  card: CreditCard,
  download: Download,
  factory: Factory,
  file: FileText,
  filter: Funnel,
  handshake: Handshake,
  help: CircleQuestionMark,
  history: History,
  home: House,
  inbox: Inbox,
  info: Info,
  landmark: Landmark,
  layout: LayoutGrid,
  lightbulb: Lightbulb,
  'list-checks': ListChecks,
  lock: Lock,
  'lock-keyhole': LockKeyhole,
  'log-out': LogOut,
  menu: Menu,
  minus: Minus,
  more: Ellipsis,
  offline: WifiOff,
  package: Package,
  map: PanelsTopLeft,
  pencil: Pencil,
  plus: Plus,
  printer: Printer,
  'qr-code': QrCode,
  receipt: Receipt,
  refresh: RefreshCw,
  scale: Scale,
  scissors: Scissors,
  search: Search,
  settings: Settings,
  shield: ShieldCheck,
  'shopping-cart': ShoppingCart,
  sliders: SlidersHorizontal,
  store: Store,
  transfer: Truck,
  trash: Trash2,
  'trend-down': TrendingDown,
  'trend-up': TrendingUp,
  undo: Undo2,
  upload: Upload,
  user: User,
  users: Users,
  utensils: UtensilsCrossed,
  wallet: Wallet,
  warehouse: Warehouse,
  warning: TriangleAlert,
  x: X,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

/** Толщина линии D·Nur (components.html: stroke-width 1.9). */
export const ICON_STROKE = 1.9;

/** Размеры по смыслу: 18 — в круге 34 (меню), 24 — плитки и нижнее меню. */
export const ICON_SIZES = { menu: 18, tile: 24 } as const;

type IconProps = {
  name: IconName;
  /** px; по умолчанию 24. 18 — иконка в круге меню. */
  size?: number;
  className?: string;
  /** Подпись для экранного диктора. Без неё иконка декоративна (`aria-hidden`) — рядом должен быть текст. */
  label?: string;
};

export function Icon({ name, size = ICON_SIZES.tile, className, label }: IconProps) {
  const Glyph = ICONS[name];
  return (
    <Glyph
      size={size}
      strokeWidth={ICON_STROKE}
      className={className}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
      focusable="false"
    />
  );
}
