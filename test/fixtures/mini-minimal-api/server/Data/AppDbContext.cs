using Microsoft.EntityFrameworkCore;
using MiniMinimal.Models;

namespace MiniMinimal.Data;

public class AppDbContext : DbContext
{
    public DbSet<Item> Items => Set<Item>();
    public DbSet<Tag> Tags => Set<Tag>();
}
