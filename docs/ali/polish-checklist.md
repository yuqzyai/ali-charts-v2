# Polish checklist (2026-11-21)

Audit of the shell on a desktop (1440×900) and a phone (430×932), side by side with TradingView. Each item is either fixed (with where) or
left open (with why). P-numbers refer to `src/app/ali/polish.css`.

## Layout and overlap
1. Fixed: the Order flow panel covered the right half of the candles on a desktop. It is now docked beside the chart like TradingView's widget panel, so the chart narrows instead (shell.ts `#ofDock`).
2. Fixed: the docked panel can be resized from its left edge (280–560 px, remembered), hidden by a double-click on that edge, and switched from a new "Order flow panel" icon on the right strip.
3. Fixed: the docked panel's header stays at the top while its body scrolls (sticky, with a hairline under it; P30).
4. Fixed: the right strip's Order flow icon shows only while Order Flow Analysis is on.
5. Fixed: a time-axis drag used to pan; it now zooms time like TradingView, and so does a finger. Pinch and double-tap reset were checked too.

## Loading and empty states
6. Fixed: the first load showed plain text on black. It is now a skeleton of the frame (toolbar, rail, status bar) with shimmering ghost candles (index.html).
7. Fixed: the splash blinked out. It now fades into the chart over 180 ms.
8. Fixed: the splash and theme colour were #0b0b0d against the shell's #050506, so the background flashed at hand-over.
9. Fixed: the chart pane was empty black until its candles came. It now shows ghost candles with "Loading candles…" and fades them out (P39).

## Typography and figures
10. Fixed: prices and percentages in the watchlist, legend, panel, status bar and quote did not line up. They now use tabular figures everywhere (P17).
11. Fixed: legend values had the same weight as names. Values are now a calmer weight and names a softer white (P18).
12. Fixed: the watchlist column heads were plain text. They are now small caps with spacing (P21).
13. Fixed: the order-flow section labels used mixed styles. They now share one small-caps style (P29).
14. Fixed: the status bar text was the same size as the panels. It is now 11.5 px and quieter (P25).
15. Fixed: the tab bar labels were bright white whether or not the tab was current. Only the current tab is bright now (P36).

## Legend
16. Fixed: the legend rows had no live values. Volume, VWAP and the Order flow lean now show their values at the hovered candle, or now when nothing is hovered.
17. Fixed: legend rows gave no hint of their buttons on a desktop. They now show a box on hover, like TradingView (P19).
18. Fixed: a hidden layer greyed only its name. Its value and hint grey too now (P20).

## Crosshair and axes
19. Fixed: the crosshair labels were light blocks, the brightest thing on a dark chart. They are now dark grey rounded tags with white figures.
20. Fixed: the time label had a fixed 80 px width and clipped "Nov 20 19:20". It now fits its text and stays inside the plot.
21. Fixed: the crosshair time tag covers any strip date it would cut, so no half-hidden label peeks out (heat-pane `#stripLabels`).

## Motion
22. Fixed: hover and press transitions ranged from none to 0.4 s. They now share one 120 ms curve (P5).
23. Fixed: the order-flow chevrons now turn in 150 ms on the shared curve (P27).
24. Fixed: a section opened by hand now fades in. The panel's redraws every 2 s do not replay it (`anim` class).
25. Fixed: the desktop dialogs' open and close now take 160 ms on the shared curve (P10).
26. Fixed: popovers and menus now fade in from their anchor (P11).
27. Fixed: phone sheets now slide on the platform-like curve with a top shadow (P12).
28. Fixed: toasts now slide up instead of appearing (P26).
29. Fixed: everything respects the system's reduce-motion setting (P38, plus the splash).

## Interaction states
30. Fixed: buttons had no pressed state. They now press in slightly when tapped or clicked (P6).
31. Fixed: list rows (menus, watchlist, indicators, drawing tools, order-flow rows) had no pressed state (P6).
32. Fixed: keyboard focus showed in some dialogs only. One accent ring is now used everywhere, and never after a mouse click (P8).
33. Fixed: the search fields had a heavy blue ring. It is now a quiet accent border with a soft glow, and dimmer placeholders (P9).
34. Fixed: disabled buttons did not look disabled (P7).
35. Fixed: three different blues marked selection (tool row, tool tile, resize grips). One accent is used now (P14).
36. Fixed: the current watchlist symbol now carries an accent edge (P21).
37. Fixed: the active timeframe button is now set apart with an inset border instead of only a fill (P24).

## Surfaces
38. Fixed: popovers used a 14 px radius and dialogs 12 px. Radii are now one per size: rows 7, buttons 8, cards 10, dialogs 12 (P13).
39. Fixed: popovers and dialogs now share one shadow (P10, P11).
40. Fixed: the browser's default white scrollbars in the panels and dialogs are now thin dark bars (P15).
41. Fixed: scrollers chained into the page and had no momentum on iOS (P16).
42. Fixed: toasts used the original's light block with a hard offset shadow. They are now a dark glass card with an action pill (P26).
43. Fixed: the phone's Order flow chip was flat. It now uses the drawing pill's glass (P32).
44. Fixed: the next-target card now matches the other cards' radius and border (P31).

## Phone
45. Fixed: these were under 44 px and are now 44 px or more: sheet and dialog close buttons, timeframe icons, legend "more" and row buttons, drawing pill buttons, dialog tabs, menu rows and tab bar (P33).
46. Fixed: held sideways, the header, chips, tab bar and drawing pill now keep clear of the notch's side insets (P34).
47. Fixed: the last row of a sheet sat under the home bar (P35).
48. Fixed: iOS showed a grey flash on every tap (P2).
49. Fixed: a long press selected the toolbar's text (P4).
50. Fixed: the whole page rubber-banded on iOS (P3).
51. Fixed: taps now give a short vibration where the browser supports it (Android). On iOS, which has no web vibration, the press-in is the cue.

## Contrast
52. Fixed: dim text (#5e5e66) was about 3:1 on the panels. It is now #6c6c76, about 4.5:1 (P1).
53. Fixed: the Order flow rows read "Bullish · 0 %". A lean under 10 % confidence now reads Neutral, and each meter is scaled by how much of its window the data covers.
54a. Fixed: the overall read could say "Bearish · 93 %" above five Neutral rows. Its confidence now also counts how much of the timeframes' weight has data.

56. Fixed: pane studies (RSI, MACD, ...) show on the phone under the chart (P40).
57. Fixed: pane studies show their values after their name, at the hovered candle or the newest; fixed levels (70/30, zero) are left out.
58. Fixed: the Indicators gallery keeps the card colour for studies already on the chart and the search icon stays on focus.

## Left open
54. Fixed: the first view now fits the candles above the volume band (`#aliFit`), and the footprint key is lighter and drops its hint and long words on a short chart.
55. Fixed for the first view: autoscale keeps the candles under the legend's last row, as TradingView's top margin does. After a manual zoom the legend can still sit over candles, as on TradingView.
