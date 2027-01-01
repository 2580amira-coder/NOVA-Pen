using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;

namespace NOVA.Pen.Overlay;

record Ink(Geometry Shape, Brush Fill);

class Surface : FrameworkElement
{
    public readonly List<Ink> Done = new();
    public List<Ink> Shown = new();
    protected override void OnRender(DrawingContext dc)
    {
        foreach (var i in Shown) dc.DrawGeometry(i.Fill, null, i.Shape);
    }
}

class PointerLayer : FrameworkElement
{
    public bool On, Laser;
    public Color Color = Colors.Red;
    public double Size = 18;
    public Point Pos;
    public readonly List<(Point P, DateTime T)> Trail = new();
    protected override void OnRender(DrawingContext dc)
    {
        if (!On) return;
        var now = DateTime.UtcNow;
        for (int i = 1; i < Trail.Count; i++)
        {
            double life = 1 - (now - Trail[i].T).TotalMilliseconds / 600;
            if (life <= 0) continue;
            var c = Color.FromArgb((byte)(220 * life), Color.R, Color.G, Color.B);
            var pen = new System.Windows.Media.Pen(new SolidColorBrush(c), Size * .5 * life)
            { StartLineCap = PenLineCap.Round, EndLineCap = PenLineCap.Round };
            dc.DrawLine(pen, Trail[i - 1].P, Trail[i].P);
        }
        dc.DrawEllipse(new SolidColorBrush(Color.FromArgb(70, Color.R, Color.G, Color.B)), null, Pos, Size, Size);
        dc.DrawEllipse(new SolidColorBrush(Color), null, Pos, Size / 2.5, Size / 2.5);
    }
}

public partial class MainWindow : Window
{
    private const int WS_EX_TRANSPARENT = 0x20, WS_EX_TOOLWINDOW = 0x80, GWL_EXSTYLE = -20;
    private readonly HttpClient http = new() { Timeout = TimeSpan.FromSeconds(5) };
    private readonly Surface ink = new();
    private readonly PointerLayer pointer = new();
    private readonly DispatcherTimer fade = new() { Interval = TimeSpan.FromMilliseconds(30) };
    private int rev, epoch, count, pointerStamp = -1;
    private bool shown = true, minimized, closed;

    private static readonly Dictionary<string, (double w, double a, double dx, double dy, double[]? dash)[]> Brushes_ = new()
    {
        ["pen"] = new[] { (1.0, 1.0, 0.0, 0.0, (double[]?)null) },
        ["pencil"] = new[] { (.7, .65, 0.0, 0.0, (double[]?)null), (.55, .5, .3, .25, new[] { .5, 1.6 }) },
        ["marker"] = new[] { (1.6, .95, 0.0, 0.0, (double[]?)null) },
        ["highlighter"] = new[] { (3.0, .35, 0.0, 0.0, (double[]?)null) },
        ["brush"] = new[] { (2.0, .12, 0.0, 0.0, (double[]?)null), (1.4, .2, 0.0, 0.0, null), (.8, .6, 0.0, 0.0, null) },
        ["chalk"] = new[] { (.9, .55, 0.0, 0.0, (double[]?)new[] { .3, 1.2 }), (.6, .55, .4, -.3, new[] { .2, 1.6 }), (.5, .5, -.4, .35, new[] { .4, 1.5 }) },
        ["eraser"] = new[] { (1.0, 1.0, 0.0, 0.0, (double[]?)null) },
    };

    public MainWindow()
    {
        InitializeComponent();
        Root.Children.Add(ink);
        Root.Children.Add(pointer);
        WindowState = WindowState.Maximized;
        SourceInitialized += (_, _) =>
        {
            var hwnd = new WindowInteropHelper(this).Handle;
            var style = GetWindowLongPtr(hwnd, GWL_EXSTYLE).ToInt64();
            SetWindowLongPtr(hwnd, GWL_EXSTYLE, new IntPtr(style | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW));
        };
        fade.Tick += (_, _) =>
        {
            pointer.Trail.RemoveAll(t => (DateTime.UtcNow - t.T).TotalMilliseconds > 600);
            pointer.InvalidateVisual();
            if (pointer.Trail.Count == 0) fade.Stop();
        };
        Loaded += async (_, _) => await SyncLoop();
        Closed += (_, _) => { closed = true; fade.Stop(); http.Dispose(); };
    }

    private async Task SyncLoop()
    {
        while (!closed)
        {
            try
            {
                int w = (int)Math.Max(200, Root.ActualWidth), h = (int)Math.Max(200, Root.ActualHeight);
                var json = await http.GetStringAsync($"http://127.0.0.1:8765/api/sync?rev={rev}&epoch={epoch}&n={count}&w={w}&h={h}");
                using var doc = JsonDocument.Parse(json);
                Apply(doc.RootElement);
                await Task.Delay(15);
            }
            catch { rev = 0; epoch = 0; await Task.Delay(700); }
        }
    }

    private void Apply(JsonElement s)
    {
        int newRev = s.GetProperty("rev").GetInt32();
        if (newRev == rev) return;

        bool min = s.GetProperty("minimized").GetBoolean(), vis = s.GetProperty("visible").GetBoolean();
        if (min != minimized)
        {
            minimized = min;
            ShowInTaskbar = min;
            WindowState = min ? WindowState.Minimized : WindowState.Maximized;
        }
        if (vis != shown) { shown = vis; if (vis) Show(); else Hide(); }

        Root.Background = s.GetProperty("mode").GetString() switch
        {
            "black" => new SolidColorBrush(Color.FromRgb(31, 61, 47)),
            "white" => Brushes.White,
            _ => Brushes.Transparent
        };

        if (s.GetProperty("reset").GetBoolean()) { ink.Done.Clear(); count = 0; }
        var added = s.GetProperty("ops");
        foreach (var op in added.EnumerateArray()) { Add(ink.Done, op); count++; }
        var active = s.GetProperty("active");
        if (active.ValueKind == JsonValueKind.Object)
        {
            ink.Shown = new List<Ink>(ink.Done);
            Add(ink.Shown, active);
        }
        else ink.Shown = ink.Done;
        ink.InvalidateVisual();

        var p = s.GetProperty("pointer");
        int stamp = p.GetProperty("t").GetInt32();
        if (stamp != pointerStamp)
        {
            pointerStamp = stamp;
            pointer.On = p.GetProperty("on").GetBoolean();
            pointer.Laser = p.GetProperty("laser").GetBoolean();
            pointer.Color = (Color)ColorConverter.ConvertFromString(p.GetProperty("color").GetString()!);
            pointer.Size = p.GetProperty("size").GetDouble();
            pointer.Pos = new Point(p.GetProperty("x").GetDouble() * Root.ActualWidth, p.GetProperty("y").GetDouble() * Root.ActualHeight);
            if (pointer.On && pointer.Laser) { pointer.Trail.Add((pointer.Pos, DateTime.UtcNow)); fade.Start(); }
            else pointer.Trail.Clear();
            pointer.InvalidateVisual();
        }
        epoch = s.GetProperty("epoch").GetInt32();
        rev = newRev;
    }

    private void Add(List<Ink> list, JsonElement op)
    {
        var tool = op.GetProperty("tool").GetString()!;
        if (tool == "clear") { list.Clear(); return; }
        double width = op.GetProperty("width").GetDouble(), alpha = op.GetProperty("alpha").GetDouble();
        var color = (Color)ColorConverter.ConvertFromString(op.GetProperty("color").GetString()!);
        var pts = op.GetProperty("points").EnumerateArray()
            .Select(p => new Point(p[0].GetDouble() * Root.ActualWidth, p[1].GetDouble() * Root.ActualHeight)).ToList();
        if (pts.Count == 1) pts.Add(new Point(pts[0].X + .1, pts[0].Y));

        foreach (var (wf, af, dx, dy, dash) in Brushes_[tool])
        {
            var fig = new PathFigure { StartPoint = pts[0] + new Vector(dx * width, dy * width), IsFilled = false };
            fig.Segments.Add(new PolyLineSegment(pts.Skip(1).Select(p => p + new Vector(dx * width, dy * width)), true));
            var pen = new System.Windows.Media.Pen(Brushes.Black, width * wf)
            { StartLineCap = PenLineCap.Round, EndLineCap = PenLineCap.Round, DashCap = PenLineCap.Round, LineJoin = PenLineJoin.Round };
            if (dash != null) pen.DashStyle = new DashStyle(dash, 0);
            var shape = new PathGeometry(new[] { fig }).GetWidenedPathGeometry(pen);

            if (tool == "eraser")
            {
                // Partial erase: cut the eraser area out of the ink it actually touches.
                for (int i = list.Count - 1; i >= 0; i--)
                {
                    if (!list[i].Shape.Bounds.IntersectsWith(shape.Bounds)) continue;
                    var rest = Geometry.Combine(list[i].Shape, shape, GeometryCombineMode.Exclude, null);
                    if (rest.IsEmpty()) list.RemoveAt(i);
                    else { rest.Freeze(); list[i] = list[i] with { Shape = rest }; }
                }
            }
            else
            {
                shape.Freeze();
                var brush = new SolidColorBrush(color) { Opacity = alpha * af };
                brush.Freeze();
                list.Add(new Ink(shape, brush));
            }
        }
    }

    [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    private static extern IntPtr GetWindowLongPtr(IntPtr h, int n);
    [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
    private static extern IntPtr SetWindowLongPtr(IntPtr h, int n, IntPtr v);
}
