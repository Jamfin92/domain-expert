namespace MiniMinimal.Endpoints;

public static class UndecidedEndpoints
{
    public static void MapReassigned()
    {
        var a = WebApplication.Create();
        a = WebApplication.Create();
        a.MapGet("/u-reassigned", () => "no");
    }

    public static void MapShadowed()
    {
        var a = WebApplication.Create();
        var f = (int a) => a;
        a.MapGet("/u-shadowed", () => "no");
    }

    public static void MapNonThis(IEndpointRouteBuilder r, RouteGroupBuilder g)
    {
        r.MapGet("/u-nonthis", () => "no");
    }

    public static void MapTwice(this IEndpointRouteBuilder r)
    {
        r.MapGet("/u-twice", () => "no");
    }

    public static void MapNever(this IEndpointRouteBuilder r)
    {
        r.MapGet("/u-never", () => "no");
    }

    public static void MapStaticCalled(this IEndpointRouteBuilder r)
    {
        r.MapGet("/u-static-call", () => "no");
    }
}

public class CtorAndProp
{
    public CtorAndProp()
    {
        WebApplication.Create().MapGet("/u-ctor", () => "no");
    }

    public int Prop
    {
        get
        {
            WebApplication.Create().MapGet("/u-prop", () => "no");
            return 1;
        }
    }
}
