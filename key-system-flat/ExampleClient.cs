// Exemplo de como validar a key a partir de um app .NET / C#
// Requer: System.Net.Http.Json (ja incluso no .NET 6+)

using System;
using System.Management; // pacote NuGet: System.Management (para pegar UUID no Windows)
using System.Net.Http;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;

class LicenseClient
{
    private const string ApiUrl = "https://SEU-PROJETO.up.railway.app/api/verify"; // troque pela URL do seu deploy
    private static readonly HttpClient http = new HttpClient();

    public static string GetHwid()
    {
        string rawId = Environment.MachineName;

        try
        {
            using var searcher = new ManagementObjectSearcher("SELECT UUID FROM Win32_ComputerSystemProduct");
            foreach (var item in searcher.Get())
            {
                rawId += "|" + item["UUID"];
                break;
            }
        }
        catch
        {
            // se falhar, segue so com o MachineName
        }

        using var sha256 = SHA256.Create();
        var bytes = sha256.ComputeHash(Encoding.UTF8.GetBytes(rawId));
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }

    public static async Task<(bool valid, string reason)> VerifyAsync(string key)
    {
        var hwid = GetHwid();
        try
        {
            var response = await http.PostAsJsonAsync(ApiUrl, new { key, hwid });
            var result = await response.Content.ReadFromJsonAsync<VerifyResponse>();
            return (result?.valid ?? false, result?.reason ?? "unknown");
        }
        catch (Exception e)
        {
            return (false, $"connection_error: {e.Message}");
        }
    }

    class VerifyResponse
    {
        public bool valid { get; set; }
        public string reason { get; set; }
        public bool first_activation { get; set; }
    }

    static async Task Main()
    {
        Console.Write("Digite sua key: ");
        var key = Console.ReadLine();

        var (valid, reason) = await VerifyAsync(key);

        if (valid)
            Console.WriteLine("Licenca valida! Acesso liberado.");
        else
            Console.WriteLine($"Licenca invalida. Motivo: {reason}");
    }
}
