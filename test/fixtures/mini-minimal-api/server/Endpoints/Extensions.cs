namespace MiniMinimal.Endpoints;

public static class RootExtensions
{
    public static IEndpointRouteBuilder MapRootExtensions(this IEndpointRouteBuilder routes)
    {
        routes.MapGet("/ext-root", ItemHandlers.List);
        routes.MapGet("/ext-bare", BareHandler);
        return routes;
    }

    public static string BareHandler() => "bare";
}

public static class GroupedExtensions
{
    public static IEndpointRouteBuilder MapGroupedExtensions(this IEndpointRouteBuilder routes)
    {
        routes.MapGet("/ext-grouped/{id:int}", (int id) => id);
        var sub = routes.MapGroup("/sub");
        sub.MapPost("/create", () => "ok");
        return routes;
    }
}
