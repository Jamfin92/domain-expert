using System.Collections.Generic;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;

namespace Nested.Api.Controllers;

// Every action returns a nested generic, so its return type ends in `>>`
// (or `>>>`), which the lexer reads as one shift token.
[ApiController]
[Route("api/[controller]")]
public class OrdersController : ControllerBase
{
    [HttpGet("{id}")]
    public async Task<ActionResult<OrderDto>> Get(int id)
    {
        var flags = id >> 2;
        flags >>= 1;
        return Ok(await Task.FromResult(new OrderDto { Id = flags }));
    }

    [HttpGet]
    public async Task<List<OrderDto>> List()
    {
        return await Task.FromResult(new List<OrderDto>());
    }

    [HttpGet("by-customer")]
    public async Task<Dictionary<string, List<OrderDto>>> ByCustomer()
    {
        return await Task.FromResult(new Dictionary<string, List<OrderDto>>());
    }

    [HttpPost]
    public Task<ActionResult<OrderDto>> Create(OrderDto dto) => Task.FromResult<ActionResult<OrderDto>>(Ok(dto));
}

public class OrderDto
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
}
