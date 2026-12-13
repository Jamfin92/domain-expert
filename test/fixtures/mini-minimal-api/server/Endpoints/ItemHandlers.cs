namespace MiniMinimal.Endpoints;

public static class ItemHandlers
{
    public static string List() => "list";
    public static string GetById(int id) => id.ToString();
    public static string Overloaded() => "a";
    public static string Overloaded(int x) => x.ToString();
    public static string Standalone() => "s";
}
